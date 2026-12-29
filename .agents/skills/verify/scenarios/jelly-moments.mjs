import { expectJelly, expectJellyArrival } from "./support/jelly.mjs";
import { settleMotion } from "./support/motion.mjs";

export const feature = "settings-usage";
export const screens = ["settings", "runs"];

const THEMES = [
  { name: "ダーク", value: "dark" },
  { name: "ライト", value: "light" },
];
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

async function openSettings(page) {
  await page.goto("/settings");
  await page.getByRole("heading", { name: "表示テーマ", exact: true }).waitFor();
  await settleMotion(page);
}

async function openRuns(page, heading) {
  await page.getByRole("link", { name: "AI結果", exact: true }).first().click();
  await page.getByRole("heading", { name: heading, exact: true }).waitFor();
}

export default async function jellyMoments({ page, step, login, signedInHome, seed, expect }) {
  const user = await seed({ verified: true, garden: "検証ゼリーの場面園", role: "owner", name: "検証 ゼリーの場面" });
  await page.emulateMedia({ reducedMotion: "no-preference", colorScheme: "light" });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  await openSettings(page);
  await expectJelly(expect, themeOption(page, "システム").icon, "settings › 開いただけ", false, () => settleMotion(page));
  for (const { name, value } of THEMES) {
    const { option, icon, radio } = themeOption(page, name);
    const watched = await expectJelly(expect, icon, `settings › テーマ「${name}」`, true, () => option.click());
    expect(await radio.isChecked() && await page.evaluate(() => document.documentElement.dataset.theme) === value, `settings: 「${name}」を選んだ配色になるはず`);
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await settleMotion(page);
      const fit = await optionFits(option);
      expect(fit.inside && !fit.scrolls && fit.height >= 44, `settings: 幅 ${width}px で「${name}」の絵と文字が枠に収まるはず: ${JSON.stringify(fit)}`);
      await option.scrollIntoViewIfNeeded();
      await step(`settings › 表示テーマ「${name}」→ 絵が動いて止まる（${watched.movedFrames}フレーム、幅${width}px）`, { screen: "settings", fullPage: false });
    }
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  const light = themeOption(page, "ライト");
  await light.radio.focus();
  await expectJelly(expect, themeOption(page, "ダーク").icon, "settings › キーボードで「ダーク」", true, () => page.keyboard.press("ArrowDown"));

  await page.goto("/");
  await signedInHome();
  const arrived = await expectJellyArrival(expect, page, EMPTY_ICON, "runs › 空の案内", true, () => openRuns(page, "表示中のAI結果はありません"));
  await step(`ナビ「AI結果」→ 空の案内の箱が一度動いて止まる（${arrived.movedFrames}フレーム）`, { screen: "runs" });

  await page.emulateMedia({ reducedMotion: "reduce" });
  await openSettings(page);
  await expectJelly(expect, light.icon, "settings › reduced-motion の「ライト」", false, () => light.option.click());
  await page.goto("/");
  await signedInHome();
  await expectJellyArrival(expect, page, EMPTY_ICON, "runs › reduced-motion の空の案内", false, () => openRuns(page, "表示中のAI結果はありません"));
  await step("reduced-motion で settings の「ライト」と runs の空の案内 → 絵は見えて動かない", { screen: "runs" });
  await page.emulateMedia({ reducedMotion: "no-preference" });
}
