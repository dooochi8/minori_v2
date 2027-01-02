import { contrastRatio } from "./support/contrast.mjs";
import { openAsNewLaunch } from "./support/launch-intro.mjs";
import { whileMotionHeld } from "./support/motion.mjs";

export const feature = "auth";
export const screens = ["login", "register", "verify-email", "legal", "invitation", "home", "not-found"];
export const initialSessionStorage = Object.freeze({});

const BRAND_MARK_SRC = "/brand/minori-mark.webp";
const MIN_TEXT_CONTRAST = 4.5;

const PANEL_SCREENS = Object.freeze([
  { screen: "login", path: "/login", heading: "ことばを育てる場所へ、 おかえりなさい。" },
  { screen: "register", path: "/register", heading: "毎日のことばを、 安心して育てる。" },
]);

const CARD_SCREENS = Object.freeze([
  { screen: "home", path: "/", heading: "毎日のことばを、安心して育てる。" },
  { screen: "verify-email", path: "/verify-email", heading: "メールアドレスを確認" },
  { screen: "invitation", path: "/invitation/verify-only-invalid", heading: "園への招待があります" },
  { screen: "legal", path: "/legal/terms", heading: "利用規約" },
  { screen: "not-found", path: "/no-such-page", heading: "ページが見つかりません" },
]);

const VIEWPORTS = Object.freeze([{ width: 320, height: 640 }, { width: 1280, height: 800 }]);

function brandState(page) {
  return page.getByRole("link", { name: "minori", exact: true }).first().evaluate((link) => {
    const image = link.querySelector("img");
    return { src: image?.getAttribute("src") ?? null, loaded: image !== null && image.complete && image.naturalWidth > 0, text: link.textContent.trim(), alt: image?.getAttribute("alt") ?? null, label: link.getAttribute("aria-label") };
  });
}

async function panelState(page) {
  const panel = await page.locator(".registration-intro").evaluate((element) => ({
    background: getComputedStyle(element).backgroundColor,
    decoration: getComputedStyle(element, "::before").content,
    texts: [...element.querySelectorAll("h1, p, a")]
      .filter((child) => child.textContent.trim().length > 0)
      .map((child) => ({ text: child.textContent.trim().slice(0, 12), color: getComputedStyle(child).color })),
  }));
  const ratios = panel.texts.map(({ text, color }) => ({ text, ratio: Math.round(contrastRatio(color, panel.background) * 100) / 100 }));
  return { background: panel.background, decoration: panel.decoration, lowest: ratios.sort((first, second) => first.ratio - second.ratio)[0] ?? null };
}

async function openScreen(page, target) {
  await page.goto(target.path);
  await page.getByRole("heading", { level: 1, name: target.heading }).waitFor();
  await page.evaluate(() => document.fonts.ready);
}

export default async function entryBrandPanel({ page, step, expect }) {
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    for (const viewport of VIEWPORTS) {
      await page.setViewportSize(viewport);
      for (const target of PANEL_SCREENS) {
        await openScreen(page, target);
        const brand = await brandState(page);
        expect(brand.src === BRAND_MARK_SRC && brand.loaded && brand.text === "", `${target.path} のロゴがマークの画像でない: ${JSON.stringify(brand)}`);
        expect(brand.label === "minori" && brand.alt === "", `${target.path} のロゴが「minori」のリンクだけとして読まれない（画像として二重に読まれる）: ${JSON.stringify(brand)}`);
        const panel = await panelState(page);
        expect(panel.background !== "rgba(0, 0, 0, 0)", `${target.path} の左の面に色がない`);
        expect(panel.decoration === "none", `${target.path} に飾りの塊（::before）が残っている: ${panel.decoration}`);
        expect(panel.lowest !== null, `${target.path} の面に文字がない`);
        expect(panel.lowest.ratio >= MIN_TEXT_CONTRAST, `${target.path} の面の文字のコントラストが ${MIN_TEXT_CONTRAST} 未満: ${JSON.stringify(panel.lowest)}`);
        await step(`${colorScheme} 幅${viewport.width}px で ${target.path} → マークのロゴと日だまりの面、面の文字の最小コントラスト ${panel.lowest.ratio}`, { screen: target.screen, fullPage: false });
      }
    }
  }

  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize(VIEWPORTS[0]);
  for (const target of CARD_SCREENS) {
    await openScreen(page, target);
    const brand = await brandState(page);
    expect(brand.src === BRAND_MARK_SRC && brand.loaded, `${target.path} のロゴがマークの画像でない: ${JSON.stringify(brand)}`);
    await step(`${target.path} → カードの上にマークのロゴ（リンク名 minori）`, { screen: target.screen, fullPage: false });
  }

  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    const dialog = page.getByRole("dialog", { name: "minori をはじめる" });
    const intro = await whileMotionHeld(page, async () => {
      await openAsNewLaunch(page, "/");
      await dialog.waitFor();
      const shown = await page.locator(".launch-intro").evaluate((overlay) => ({ background: getComputedStyle(overlay).backgroundColor, mark: overlay.querySelector(".launch-mark")?.getAttribute("src") ?? null }));
      await step(`${colorScheme} 起動演出（動きを減らす設定）→ マークの画像 ${shown.mark}・背景 ${shown.background}`, { screen: "home", fullPage: false });
      return shown;
    });
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await page.emulateMedia({ colorScheme, reducedMotion: "no-preference" });
    await page.getByRole("heading", { level: 1, name: "毎日のことばを、安心して育てる。" }).waitFor();
    const home = await page.locator("main").evaluate((main) => getComputedStyle(main).backgroundColor);
    const brand = await brandState(page);
    expect(intro.mark === BRAND_MARK_SRC && brand.src === intro.mark, `起動演出とホームのマークが違う: ${intro.mark} / ${brand.src}`);
    expect(intro.background === home, `起動演出とホームの背景に色の段差がある: ${intro.background} / ${home}`);
    await step(`${colorScheme} 演出が消えたあとのホーム → 同じマークと同じ背景 ${home}`, { screen: "home", fullPage: false });
  }
}
