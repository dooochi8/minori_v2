export const DEFAULT_TEXT_PX = 16;
const FIXED_TEXT_SHARE = 13 / 16;

export async function setTextSize(page, browserSettings, standard) {
  await browserSettings.send("Page.setFontSizes", { fontSizes: { standard, fixed: Math.round(standard * FIXED_TEXT_SHARE) } });
  await page.waitForFunction((size) => getComputedStyle(document.documentElement).fontSize === `${size}px`, standard);
}
