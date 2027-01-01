import { expectJelly, expectJellyArrival } from "./support/jelly.mjs";
import { settleMotion } from "./support/motion.mjs";

export const feature = "settings-usage";
export const screens = ["settings", "runs"];

const THEMES = [
  { name: "ダーク", value: "dark" },
  { name: "ライト", value: "light" },
  { name: "システム", value: "system" },
];
const CHOSEN_THEMES = THEMES.filter(({ value }) => value !== "system");
const WIDTHS = [1280, 390, 320];
const EMPTY_ICON = ".ai-results-message__icon .jelly-icon";

function themeOption(page, name) {
  const option = page.locator(".theme-option").filter({ hasText: name });
  return { option, icon: option.locator(".jelly-icon"), radio: option.getByRole("radio") };
}

async function optionFits(option) {
  return option.evaluate((label) => {
    const face = label.querySelector(":scope > span");
    const outer = face.getBoundingClientRect();
    const inside = [...face.querySelectorAll(".jelly-icon, strong, small")].every((part) => {
      const box = part.getBoundingClientRect();
      return box.left >= outer.left && box.right <= outer.right && box.top >= outer.top && box.bottom <= outer.bottom;
    });
    return { inside, height: outer.height, scrolls: document.documentElement.scrollWidth > document.documentElement.clientWidth };
  });
}

async function openFromHome(page, link, heading) {
  await page.getByRole("link", { name: link, exact: true }).first().click();
  await page.getByRole("heading", { level: 2, name: heading, exact: true }).waitFor();
}

export default async function jellyMoments({ page, step, login, signedInHome, seed, expect }) {
  const user = await seed({ verified: true, garden: "検証ゼリーの場面園", role: "owner", name: "検証 ゼリーの場面" });
  await page.emulateMedia({ reducedMotion: "no-preference", colorScheme: "light" });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  const openSettings = () => openFromHome(page, "設定", "表示テーマ");
  const openRuns = () => openFromHome(page, "AI結果", "表示中のAI結果はありません");
  const backToHome = async () => {
    await page.goto("/");
    await signedInHome();
  };

  for (const { name, value } of THEMES) {
    await backToHome();
    await expectJellyArrival(expect, page, `.theme-option:has(input[value="${value}"]) .jelly-icon`, `settings › 開いただけの「${name}」`, false, openSettings);
  }

  for (const { name, value } of CHOSEN_THEMES) {
    const { option, icon, radio } = themeOption(page, name);
    await page.setViewportSize({ width: WIDTHS[0], height: 900 });
    await settleMotion(page);
    const watched = await expectJelly(expect, icon, `settings › テーマ「${name}」`, true, () => option.click());
    expect(await radio.isChecked() && await page.evaluate(() => document.documentElement.dataset.theme) === value, `settings: 「${name}」を選んだ配色になるはず`);
    await step(`settings › 表示テーマ「${name}」→ 絵が動いて元の形へ戻る（${watched.movedFrames}フレーム）`, { screen: "settings", fullPage: false });
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await settleMotion(page);
      const fit = await optionFits(option);
      expect(fit.inside && !fit.scrolls && fit.height >= 44, `settings: 幅 ${width}px で「${name}」の絵と文字が枠に収まるはず: ${JSON.stringify(fit)}`);
      await option.scrollIntoViewIfNeeded();
      await step(`settings › 「${name}」の配色、幅 ${width}px → 絵と文字が枠に収まる`, { screen: "settings", fullPage: false });
    }
  }
  await page.setViewportSize({ width: WIDTHS[0], height: 900 });
  const light = themeOption(page, "ライト");
  await light.radio.focus();
  await expectJelly(expect, themeOption(page, "ダーク").icon, "settings › キーボードで「ダーク」", true, () => page.keyboard.press("ArrowDown"));

  await backToHome();
  const arrived = await expectJellyArrival(expect, page, EMPTY_ICON, "runs › 空の案内", true, openRuns);
  await step(`ナビ「AI結果」→ 空の案内の箱が一度だけ動いて止まる（${arrived.movedFrames}フレーム）`, { screen: "runs" });

  await page.emulateMedia({ reducedMotion: "reduce" });
  await backToHome();
  await openSettings();
  await expectJelly(expect, light.icon, "settings › reduced-motion の「ライト」", false, () => light.option.click());
  await backToHome();
  await expectJellyArrival(expect, page, EMPTY_ICON, "runs › reduced-motion の空の案内", false, openRuns);
  await step("reduced-motion で settings の「ライト」と runs の空の案内 → 絵は見えて動かない", { screen: "runs" });
  await page.emulateMedia({ reducedMotion: "no-preference" });
}
