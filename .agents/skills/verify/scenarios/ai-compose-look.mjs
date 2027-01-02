import { COMPOSE_FILLS } from "./support/compose-inputs.mjs";
import { contrastRatio } from "./support/contrast.mjs";
import { settleMotion } from "./support/motion.mjs";
import { lowestTextContrast } from "./support/surface-contrast.mjs";

export const feature = "ai-compose";
export const screens = ["mail", "youroku"];

const CARD = ".compose-submit-card";
const APPS = [
  { screen: "mail", generate: "返信文面を生成" },
  { screen: "youroku", generate: "指導要録を生成" },
];
const WIDTHS = [{ width: 1280, height: 800 }, { width: 320, height: 640 }];
const THEMES = ["light", "dark"];
const TEXT_SIZES = ["100%", "200%"];
const TEXT_CONTRAST = 4.5;
const PART_CONTRAST = 3;

const lowestAgainst = (color, surfaces) => Math.min(...surfaces.map((surface) => contrastRatio(color, surface)));

async function cardLook(card) {
  return card.evaluate((element) => {
    const painted = (token) => {
      const probe = element.appendChild(document.createElement("i"));
      probe.style.color = `var(${token})`;
      const { color } = getComputedStyle(probe);
      probe.remove();
      return color;
    };
    return {
      ready: element.hasAttribute("data-ready"),
      lit: getComputedStyle(element, "::before").opacity,
      surfaces: [painted("--color-spotlight"), painted("--color-spotlight-glow")],
      parts: [
        { name: "生成ボタン", color: getComputedStyle(element.querySelector(".compose-generate")).backgroundColor },
        ...[...element.querySelectorAll("input[type=checkbox]:checked")].map((box) => ({ name: "チェック済みの印", color: getComputedStyle(box).accentColor })),
      ],
    };
  });
}

async function focusRing(page, button) {
  await button.evaluate((element) => element.blur());
  await page.keyboard.press("Tab");
  for (let moves = 0; moves < 60 && !(await button.evaluate((element) => element === document.activeElement)); moves += 1) await page.keyboard.press("Tab");
  return button.evaluate((element) => {
    const { outlineColor, outlineStyle, outlineWidth } = getComputedStyle(element);
    return { focused: element === document.activeElement, outlineColor, outlineStyle, outlineWidth };
  });
}

async function expectLitCard({ page, step, expect, screen, button }) {
  const card = page.locator(CARD);
  for (const viewport of WIDTHS) {
    await page.setViewportSize(viewport);
    for (const theme of THEMES) {
      await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
      for (const size of TEXT_SIZES) {
        const name = `${viewport.width}px ${theme} 文字${size}`;
        await page.evaluate((value) => { document.documentElement.style.fontSize = value; }, size);
        await settleMotion(page);
        const look = await cardLook(card);
        expect(look.lit === "1", `${screen} ${name}: 生成できるのにカードが灯らない`);
        const lowest = await lowestTextContrast(page, CARD);
        expect(lowest.ratio >= TEXT_CONTRAST, `${screen} ${name}: 「${lowest.text}」の後ろの最も近い画素とのコントラストが ${lowest.ratio.toFixed(2)}:1`);
        const edges = look.parts.map((part) => ({ name: part.name, ratio: lowestAgainst(part.color, look.surfaces) }));
        for (const edge of edges) expect(edge.ratio >= PART_CONTRAST, `${screen} ${name}: ${edge.name}と濃い面の境目が ${edge.ratio.toFixed(2)}:1`);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow <= 0, `${screen} ${name}: 横に ${overflow}px はみ出す`);
        await step(`${screen} › ${name} の生成カード → 光とざらつきを含む画素で文字は最低 ${lowest.ratio.toFixed(2)}:1、${edges.map((edge) => `${edge.name}の境目は ${edge.ratio.toFixed(2)}:1`).join("、")}`, { screen, fullPage: false });
      }
      await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
      const ring = await focusRing(page, button);
      const visible = ring.focused && ring.outlineStyle !== "none" && Number.parseFloat(ring.outlineWidth) >= 2;
      expect(visible, `${screen} ${viewport.width}px ${theme}: 生成ボタンのフォーカスの輪が見えない（${JSON.stringify(ring)}）`);
      const ratio = lowestAgainst(ring.outlineColor, (await cardLook(card)).surfaces);
      expect(ratio >= PART_CONTRAST, `${screen} ${viewport.width}px ${theme}: フォーカスの輪と濃い面が ${ratio.toFixed(2)}:1`);
      await step(`${screen} › ${viewport.width}px ${theme} で Tab で生成ボタンへ → 輪は濃い面に対して ${ratio.toFixed(2)}:1`, { screen, fullPage: false });
    }
  }
}

async function expectPlainInHighContrast({ page, step, expect, screen }) {
  await page.setViewportSize(WIDTHS[0]);
  await page.emulateMedia({ forcedColors: "active" });
  const plain = await page.evaluate((selector) => {
    const card = document.querySelector(selector);
    const decorations = [[card, "::before"], [card, "::after"], [document.querySelector(".compose-layout__result"), "::after"]];
    return {
      contents: decorations.map(([element, pseudo]) => getComputedStyle(element, pseudo).content),
      heading: getComputedStyle(card.querySelector("h2")).color,
      surface: getComputedStyle(card).backgroundColor,
    };
  }, CARD);
  expect(plain.contents.every((content) => content === "none"), `${screen}: ハイコントラストでは飾りを描かない: ${plain.contents.join("、")}`);
  const ratio = contrastRatio(plain.heading, plain.surface);
  expect(ratio >= TEXT_CONTRAST, `${screen}: ハイコントラストの生成カードの見出しが ${ratio.toFixed(2)}:1`);
  await step(`${screen} › ハイコントラスト → 飾りなし、見出しは ${ratio.toFixed(2)}:1`, { screen, fullPage: false });
  await page.emulateMedia({ forcedColors: "none" });
}

export default async function aiComposeLook({ page, run, step, login, signedInHome, seed, expect }) {
  expect(run.aiAvailable === true, "`launch --synthetic` で起動した run が必要");
  const owner = await seed({ verified: true, garden: "検証ひだまり園", role: "owner", name: "検証 ひだまり" });
  expect(await login(owner) === 200, "ログインに失敗した");
  await signedInHome();

  for (const { screen, generate } of APPS) {
    await page.setViewportSize(WIDTHS[0]);
    await page.goto(`/ai/${screen}`);
    const button = page.getByRole("button", { name: generate, exact: true });
    await button.waitFor();
    await settleMotion(page);
    const before = await cardLook(page.locator(CARD));
    expect(!before.ready && before.lit === "0" && await button.isDisabled(), `${screen}: 確認前は生成カードを灯さず、ボタンも押せない: ${JSON.stringify(before)}`);
    await step(`${screen} › 確認前の生成カード → 淡い面のまま`, { screen, fullPage: false });

    await COMPOSE_FILLS[screen](page);
    await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
    await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
    await page.mouse.move(0, 0);
    await page.locator(`${CARD}[data-ready]`).waitFor();
    await expectLitCard({ page, step, expect, screen, button });
    await expectPlainInHighContrast({ page, step, expect, screen });
  }
}
