export async function waitOutServerLimit(page, remainingMs) {
  await page.waitForTimeout(Math.max(0, remainingMs));
}
