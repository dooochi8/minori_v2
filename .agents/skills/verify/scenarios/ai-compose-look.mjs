import { contrastRatio } from "./support/contrast.mjs";
import { settleMotion } from "./support/motion.mjs";
import { lowestTextContrast } from "./support/surface-contrast.mjs";

export const feature = "ai-compose";
export const screens = ["mail"];

const CARD = ".compose-submit-card";
const WIDTHS = [{ width: 1280, height: 800 }, { width: 320, height: 640 }];
const THEMES = ["light", "dark"];
const TEXT_SIZES = ["100%", "200%"];
const TEXT_CONTRAST = 4.5;
const PART_CONTRAST = 3;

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
      button: getComputedStyle(element.querySelector(".compose-generate")).backgroundColor,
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

export default async function aiComposeLook({ page, run, step, login, signedInHome, seed, expect }) {
  expect(run.aiAvailable === true, "`launch --synthetic` で起動した run が必要");
  const owner = await seed({ verified: true, garden: "検証ひだまり園", role: "owner", name: "検証 ひだまり" });
  expect(await login(owner) === 200, "ログインに失敗した");
  await signedInHome();

  await page.goto("/ai/mail");
  const card = page.locator(CARD);
  const button = page.getByRole("button", { name: "返信文面を生成", exact: true });
  await button.waitFor();
  await settleMotion(page);
  const before = await cardLook(card);
  expect(!before.ready && before.lit === "0" && await button.isDisabled(), `確認前は生成カードを灯さず、ボタンも押せない: ${JSON.stringify(before)}`);
  await step("mail › 確認前の生成カード → 淡い面のまま", { screen: "mail", fullPage: false });

  await page.getByLabel("受信したメール").fill("明日のお迎えは祖母が行きます。");
  await page.getByLabel("返信で伝える要点").fill("了解した。");
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.mouse.move(0, 0);
  await page.locator(`${CARD}[data-ready]`).waitFor();

  for (const viewport of WIDTHS) {
    await page.setViewportSize(viewport);
    for (const theme of THEMES) {
      await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
      for (const size of TEXT_SIZES) {
        const name = `${viewport.width}px ${theme} 文字${size}`;
        await page.evaluate((value) => { document.documentElement.style.fontSize = value; }, size);
        await settleMotion(page);
        const look = await cardLook(card);
        expect(look.lit === "1", `${name}: 生成できるのにカードが灯らない`);
        const lowest = await lowestTextContrast(page, CARD);
        expect(lowest.ratio >= TEXT_CONTRAST, `${name}: 「${lowest.text}」の後ろの最も近い画素とのコントラストが ${lowest.ratio.toFixed(2)}:1`);
        const edge = Math.min(...look.surfaces.map((surface) => contrastRatio(look.button, surface)));
        expect(edge >= PART_CONTRAST, `${name}: 生成ボタンと濃い面の境目が ${edge.toFixed(2)}:1（${JSON.stringify(look)}）`);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow <= 0, `${name}: 横に ${overflow}px はみ出す`);
        await step(`mail › ${name} の生成カード → 光とざらつきを含む画素で文字は最低 ${lowest.ratio.toFixed(2)}:1、ボタンの境目は ${edge.toFixed(2)}:1`, { screen: "mail", fullPage: false });
      }
      await page.evaluate(() => { document.documentElement.style.fontSize = ""; });
      const ring = await focusRing(page, button);
      const visible = ring.focused && ring.outlineStyle !== "none" && Number.parseFloat(ring.outlineWidth) >= 2;
      const ratio = Math.min(...(await cardLook(card)).surfaces.map((surface) => contrastRatio(ring.outlineColor, surface)));
      expect(visible && ratio >= PART_CONTRAST, `${viewport.width}px ${theme}: 生成ボタンのフォーカスの輪が見えない（${JSON.stringify(ring)}、${ratio.toFixed(2)}:1）`);
      await step(`mail › ${viewport.width}px ${theme} で Tab で生成ボタンへ → 輪は濃い面に対して ${ratio.toFixed(2)}:1`, { screen: "mail", fullPage: false });
    }
  }

  await page.emulateMedia({ forcedColors: "active" });
  const plain = await card.evaluate((element) => getComputedStyle(element, "::before").content);
  expect(plain === "none", `ハイコントラストでは濃い面の飾りを描かない: ${plain}`);
  await page.emulateMedia({ forcedColors: "none" });
}
