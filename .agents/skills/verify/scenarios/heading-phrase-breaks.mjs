import path from "node:path";
import { pathToFileURL } from "node:url";

export const feature = "screens";
export const screens = ["login", "register", "verify-email", "legal", "home", "mail", "seisaku", "nurie", "illust", "youroku", "kotoba", "otayori", "denwa", "hiyari", "asobi", "hattatsu", "ehon", "image-prep", "shared-form"];

export const WIDTHS = Object.freeze([1280, 768, 320]);

const WITHOUT_AUTO_PHRASE = "h1, h2, h3 { word-break: normal !important; }";

const SIGNED_OUT_TARGETS = Object.freeze([
  { screen: "login", path: "/login", heading: "ことばを育てる場所へ、" },
  { screen: "register", path: "/register", heading: "毎日のことばを、" },
  { screen: "verify-email", path: "/verify-email", heading: "メールアドレスを確認" },
  { screen: "legal", path: "/legal/privacy", document: "privacy" },
  { screen: "legal", path: "/legal/terms", document: "terms" },
  { screen: "home", path: "/", heading: "毎日のことばを、安心して育てる。" },
]);

const SIGNED_IN_TARGETS = Object.freeze([
  { screen: "home", path: "/", heading: "おかえりなさい。" },
  { screen: "mail", path: "/ai/mail", heading: "メール返信を整える" },
  { screen: "seisaku", path: "/ai/seisaku", heading: "製作レシピを整える" },
  { screen: "nurie", path: "/ai/nurie", heading: "ぬりえを整える" },
  { screen: "illust", path: "/ai/illust", heading: "イラストを整える" },
  { screen: "youroku", path: "/ai/youroku", heading: "指導要録を整える" },
  { screen: "kotoba", path: "/ai/kotoba", heading: "言葉をモンテ流に変える" },
  { screen: "otayori", path: "/ai/otayori", heading: "お便りをつくる" },
  { screen: "denwa", path: "/ai/denwa", heading: "電話の台本をつくる" },
  { screen: "hiyari", path: "/ai/hiyari", heading: "ヒヤリハットの報告をつくる" },
  { screen: "asobi", path: "/ai/asobi", heading: "遊びの案をつくる" },
  { screen: "hattatsu", path: "/ai/hattatsu", heading: "関わり方を考える" },
  { screen: "ehon", path: "/ai/ehon", heading: "絵本を探す" },
  { screen: "image-prep", path: "/image-prep", heading: "画像を準備する" },
  { screen: "shared-form", path: "/ai/shared-form", heading: "フォームの共通画面" },
]);

async function measureHeading(page, headingText) {
  const headings = page.getByRole("heading", { level: 1 });
  const heading = (headingText ? headings.filter({ hasText: headingText }) : headings).first();
  await heading.waitFor();
  await page.evaluate(() => document.fonts.ready);
  return heading.evaluate((element) => {
    const boundaries = new Set();
    const glyphs = [];
    const visit = (node, phrased) => {
      if (node.nodeType === Node.TEXT_NODE) {
        if (!phrased) return;
        for (let index = 0; index < node.data.length; index += 1) {
          if (/\s/u.test(node.data[index])) continue;
          const range = document.createRange();
          range.setStart(node, index);
          range.setEnd(node, index + 1);
          const rect = range.getClientRects()[0];
          if (rect) glyphs.push({ text: node.data[index], top: rect.top, height: rect.height });
        }
        return;
      }
      if (node.nodeName === "WBR") boundaries.add(glyphs.length);
      const phraseText = node instanceof Element && node.classList.contains("phrase-text");
      for (const child of node.childNodes) visit(child, phrased || phraseText);
      if (phraseText) boundaries.add(glyphs.length);
    };
    visit(element, false);
    const lines = [];
    for (const glyph of glyphs) {
      const line = lines.at(-1);
      if (line && glyph.top < line.top + line.height / 2) line.text += glyph.text;
      else lines.push({ text: glyph.text, top: glyph.top, height: glyph.height });
    }
    return {
      text: [...element.querySelectorAll(".phrase-text")].map((phrase) => phrase.textContent).join("") || element.textContent,
      lines: lines.map((line) => line.text),
      phrased: element.querySelector(".phrase-text") !== null,
      boundaries: [...boundaries],
    };
  });
}

function misplacedBreaks({ lines, boundaries }) {
  const allowed = new Set(boundaries);
  const misplaced = [];
  let offset = 0;
  for (const line of lines.slice(0, -1)) {
    offset += line.length;
    if (!allowed.has(offset)) misplaced.push(offset);
  }
  return misplaced;
}

async function checkHeadings(page, step, targets, documents, failures) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 800 });
    for (const target of targets) {
      await page.goto(target.path);
      await page.addStyleTag({ content: WITHOUT_AUTO_PHRASE });
      const measured = await measureHeading(page, target.heading);
      const label = `${width}px ${target.path}`;
      if (!measured.phrased) failures.push(`${label}: 見出し「${measured.text}」が文節で区切られていない`);
      if (target.document && measured.text !== documents[target.document].title) failures.push(`${label}: 見出し「${measured.text}」が文書名「${documents[target.document].title}」と違う`);
      if (misplacedBreaks(measured).length > 0) failures.push(`${label}: 文節の途中で折れた: ${measured.lines.join("／")}`);
      await step(`${target.path} を幅 ${width}px で開く → 見出し「${measured.lines.join("／")}」`, { screen: target.screen, fullPage: false });
    }
  }
}

export default async function headingPhraseBreaks({ page, step, login, signedInHome, account, options, expect }) {
  const { CONSENT_DOCUMENTS } = await import(pathToFileURL(path.join(process.cwd(), "packages/contracts/dist/index.js")).href);
  const failures = [];
  await checkHeadings(page, step, SIGNED_OUT_TARGETS, CONSENT_DOCUMENTS, failures);

  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();
  await checkHeadings(page, step, SIGNED_IN_TARGETS, CONSENT_DOCUMENTS, failures);

  expect(failures.length === 0, `見出しが文節で折れていない:\n${failures.join("\n")}`);
}
