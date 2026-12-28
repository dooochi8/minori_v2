const LAUNCH_SESSION_KEY = "minori:launch-intro-session";
const DOCUMENT_WITHOUT_APP = "/brand/minori-mark.webp";

export async function openAsNewLaunch(page, path) {
  await page.goto(DOCUMENT_WITHOUT_APP);
  const contentType = await page.evaluate((key) => {
    window.sessionStorage.removeItem(key);
    return document.contentType;
  }, LAUNCH_SESSION_KEY);
  if (!contentType.startsWith("image/")) throw new Error(`起動の印は、アプリの JS がない画像の文書で消す。${DOCUMENT_WITHOUT_APP} が ${contentType} で開いた`);
  await page.goto(path);
}
