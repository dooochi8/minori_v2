export const feature = "home-shell";
export const screens = ["home"];

const GARDEN = "検証ひとつ園";
const NOTICE = ".home-hero__note";
const VIEWPORTS = Object.freeze([
  { name: "320px", width: 320, height: 640, notice: "hidden" },
  { name: "1280px", width: 1280, height: 800, notice: "shown" },
]);

export default async function homeCompactGarden({ page, step, login, seed, expect }) {
  const user = await seed({ verified: true, garden: GARDEN, role: "owner" });
  expect(await login(user) === 200, "園が1つの利用者のログインに失敗した");
  await page.getByText("SIGNED IN", { exact: true }).waitFor();

  for (const viewport of VIEWPORTS) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto("/");
    const gardenPanel = page.getByRole("region", { name: "所属する園" });
    await gardenPanel.getByText(GARDEN, { exact: true }).waitFor();
    expect(await gardenPanel.getByRole("combobox").count() === 0, `${viewport.name}: 園が1つなら切替の操作を出さないはず`);
    expect(await gardenPanel.getByRole("heading").count() === 0, `${viewport.name}: 園が1つなら園の見出しを出さないはず`);
    const firstCard = page.locator(".ai-app-card").first();
    await firstCard.waitFor();
    await page.waitForLoadState("networkidle");
    if (viewport.notice === "hidden") {
      await page.locator(NOTICE).evaluateAll((notices) => {
        for (const notice of notices) notice.style.display = "none";
      });
    }
    const measured = await firstCard.evaluate((card) => {
      const bottomNavigation = document.querySelector(".bottom-navigation");
      const navigationTop = bottomNavigation && getComputedStyle(bottomNavigation).display !== "none"
        ? bottomNavigation.getBoundingClientRect().top
        : window.innerHeight;
      return { top: card.getBoundingClientRect().top, visibleBottom: Math.min(window.innerHeight, navigationTop) };
    });
    expect(measured.top < measured.visibleBottom, `${viewport.name}: 最初の画面に AI App のカードが入らない（カードの上端 ${Math.round(measured.top)}px / 見える範囲の下端 ${Math.round(measured.visibleBottom)}px）`);
    const noticeLabel = viewport.notice === "hidden" ? "告知を外した状態で" : "";
    await step(`home › 園が1つの利用者を ${viewport.name} で開く → 園は1行、${noticeLabel}AI Appのカードが最初の画面に入る`, { screen: "home", fullPage: false });
  }
}
