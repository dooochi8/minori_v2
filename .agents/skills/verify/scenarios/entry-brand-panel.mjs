export const feature = "auth";
export const screens = ["login", "register", "verify-email", "legal", "invitation", "home", "not-found"];
export const initialSessionStorage = Object.freeze({});

const BRAND_MARK_SRC = "/brand/minori-mark.webp";
const MIN_TEXT_CONTRAST = 4.5;
const SESSION_KEY = "minori:launch-intro-session";
const SEEN_KEY = "minori:launch-intro-seen";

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

function panelState(page) {
  return page.locator(".registration-intro").evaluate((panel) => {
    const channel = (value) => {
      const scaled = value / 255;
      return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
    };
    const luminance = (color) => {
      const [red, green, blue] = color.match(/[\d.]+/gu).map(Number);
      return 0.2126 * channel(red) + 0.7152 * channel(green) + 0.0722 * channel(blue);
    };
    const contrast = (foreground, background) => {
      const [light, dark] = [luminance(foreground), luminance(background)].sort((first, second) => second - first);
      return (light + 0.05) / (dark + 0.05);
    };
    const background = getComputedStyle(panel).backgroundColor;
    const texts = [...panel.querySelectorAll("h1, p, a")]
      .filter((element) => element.textContent.trim().length > 0)
      .map((element) => ({ text: element.textContent.trim().slice(0, 12), ratio: Math.round(contrast(getComputedStyle(element).color, background) * 100) / 100 }));
    return { background, decoration: getComputedStyle(panel, "::before").content, lowest: texts.sort((first, second) => first.ratio - second.ratio)[0] };
  });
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
    await page.emulateMedia({ colorScheme });
    await page.goto("/");
    await page.evaluate(([sessionKey, seenKey]) => {
      window.sessionStorage.removeItem(sessionKey);
      window.localStorage.removeItem(seenKey);
    }, [SESSION_KEY, SEEN_KEY]);
    await page.reload();
    const dialog = page.getByRole("dialog", { name: "minori をはじめる" });
    await dialog.waitFor();
    const intro = await page.locator(".launch-intro").evaluate((overlay) => ({ background: getComputedStyle(overlay).backgroundColor, mark: overlay.querySelector(".launch-mark")?.getAttribute("src") ?? null }));
    await step(`${colorScheme} 起動演出 → マークの画像 ${intro.mark}・背景 ${intro.background}`, { screen: "home", fullPage: false });
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    await page.getByRole("heading", { level: 1, name: "毎日のことばを、安心して育てる。" }).waitFor();
    const home = await page.locator("main").evaluate((main) => getComputedStyle(main).backgroundColor);
    const brand = await brandState(page);
    expect(intro.mark === BRAND_MARK_SRC && brand.src === intro.mark, `起動演出とホームのマークが違う: ${intro.mark} / ${brand.src}`);
    expect(intro.background === home, `起動演出とホームの背景に色の段差がある: ${intro.background} / ${home}`);
    await step(`${colorScheme} 演出が消えたあとのホーム → 同じマークと同じ背景 ${home}`, { screen: "home", fullPage: false });
  }
}
