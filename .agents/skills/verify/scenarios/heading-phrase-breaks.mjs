export const feature = "screens";
export const screens = ["login", "register", "verify-email", "legal", "home", "mail", "shared-form"];

export const WIDTHS = Object.freeze([1280, 768, 320]);

const SIGNED_OUT_HEADINGS = Object.freeze([
  { screen: "login", path: "/login", phrases: ["ことばを", "育てる", "場所へ、", "おかえり", "なさい。"] },
  { screen: "register", path: "/register", phrases: ["毎日の", "ことばを、", "安心して", "育てる。"] },
  { screen: "verify-email", path: "/verify-email", phrases: ["メールアドレスを", "確認"] },
  { screen: "legal", path: "/legal/privacy", phrases: ["プライバシー", "ポリシー"] },
  { screen: "legal", path: "/legal/terms", phrases: ["利用規約"] },
  { screen: "home", path: "/", phrases: ["毎日の", "ことばを、", "安心して", "育てる。"] },
]);

const SIGNED_IN_HEADINGS = Object.freeze([
  { screen: "mail", path: "/ai/mail", phrases: ["メール返信を", "整える"] },
  { screen: "shared-form", path: "/ai/shared-form", phrases: ["フォームの", "共通画面"] },
]);

function phraseBoundaries(phrases) {
  const boundaries = new Set();
  let offset = 0;
  for (const phrase of phrases) {
    offset += phrase.length;
    boundaries.add(offset);
  }
  return boundaries;
}

async function headingLines(page, name) {
  const heading = page.getByRole("heading", { level: 1 }).filter({ hasText: name });
  await heading.waitFor();
  return heading.evaluate((element) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const glyphs = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      for (let index = 0; index < node.data.length; index += 1) {
        if (/\s/u.test(node.data[index])) continue;
        const range = document.createRange();
        range.setStart(node, index);
        range.setEnd(node, index + 1);
        const rect = range.getClientRects()[0];
        if (rect) glyphs.push({ text: node.data[index], top: rect.top, height: rect.height });
      }
    }
    const lines = [];
    for (const glyph of glyphs) {
      const line = lines.at(-1);
      if (line && glyph.top < line.top + line.height / 2) line.text += glyph.text;
      else lines.push({ text: glyph.text, top: glyph.top, height: glyph.height });
    }
    return lines.map((line) => line.text);
  });
}

function misplacedBreaks(lines, phrases) {
  const boundaries = phraseBoundaries(phrases);
  const misplaced = [];
  let offset = 0;
  for (const line of lines.slice(0, -1)) {
    offset += line.length;
    if (!boundaries.has(offset)) misplaced.push(offset);
  }
  return misplaced;
}

async function checkHeadings(page, step, targets, failures) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 800 });
    for (const target of targets) {
      await page.goto(target.path);
      const lines = await headingLines(page, target.phrases.join(""));
      const expected = target.phrases.join("");
      if (lines.join("") !== expected) {
        failures.push(`${width}px ${target.path}: 見出しが「${expected}」ではない: ${lines.join("／")}`);
        continue;
      }
      if (misplacedBreaks(lines, target.phrases).length > 0) failures.push(`${width}px ${target.path}: 文節の途中で折れた: ${lines.join("／")}`);
      await step(`${target.path} を幅 ${width}px で開く → 見出し「${lines.join("／")}」`, { screen: target.screen, fullPage: false });
    }
  }
}

export default async function headingPhraseBreaks({ page, step, login, account, options, expect }) {
  const failures = [];
  await checkHeadings(page, step, SIGNED_OUT_HEADINGS, failures);

  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await page.getByText("SIGNED IN", { exact: true }).waitFor();
  await checkHeadings(page, step, SIGNED_IN_HEADINGS, failures);

  expect(failures.length === 0, `見出しが文節の途中で折れている:\n${failures.join("\n")}`);
}
