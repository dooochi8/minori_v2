export const feature = "auth";
export const screens = ["settings", "home", "login"];

const SESSION_PATH = "/api/auth/get-session";
const SIGNED_OUT_HEADING = "毎日のことばを、安心して育てる。";
const SESSION_COOKIE = /session_token$/u;

function sessionStatus(page) {
  return page.evaluate(async (sessionPath) => {
    const response = await fetch(sessionPath, { credentials: "same-origin", cache: "no-store" });
    const body = await response.json().catch(() => null);
    return { httpStatus: response.status, status: body?.status ?? null, code: body?.code ?? null };
  }, SESSION_PATH);
}

async function sessionCookies(context) {
  return (await context.cookies()).filter((cookie) => SESSION_COOKIE.test(cookie.name));
}

async function openSettings(page, garden) {
  await page.goto("/settings");
  await page.getByRole("heading", { name: "設定", exact: true }).waitFor();
  await page.getByText(garden.name).first().waitFor();
}

async function waitSignedOut(page) {
  await page.getByRole("heading", { name: SIGNED_OUT_HEADING }).waitFor();
  await page.getByRole("link", { name: "ログイン", exact: true }).first().waitFor();
}

export default async function authSessionLifecycle({ page, context, step, login, signedInHome, logout, seed, expireSessions, note, expect }) {
  const user = await seed({ verified: true, garden: "検証あおば園", role: "owner", name: "検証 Session" });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  await openSettings(page, user.garden);
  await page.reload();
  await page.getByRole("heading", { name: "設定", exact: true }).waitFor();
  await page.getByText(user.garden.name).first().waitFor();
  const restored = await sessionStatus(page);
  expect(restored.httpStatus === 200 && restored.status === "authenticated", `再読み込み後の get-session が authenticated でない: ${JSON.stringify(restored)}`);
  await step("settings を再読み込み → ログインしたまま、選んだ園の設定を表示（Session の復元）", { screen: "settings", fullPage: false });

  const secondTab = await context.newPage();
  await secondTab.goto("/");
  await secondTab.locator("#home-title").waitFor();
  await secondTab.getByText(user.garden.name).first().waitFor();
  const secondTabSession = await sessionStatus(secondTab);
  const secondTabUrl = secondTab.url();
  await secondTab.close();
  expect(secondTabSession.status === "authenticated", `新しいタブの get-session が authenticated でない: ${JSON.stringify(secondTabSession)}`);
  note("新しいタブ", [`URL ${new URL(secondTabUrl).pathname}、見出し #home-title と園「${user.garden.name}」を表示、get-session は ${secondTabSession.status}`]);
  await step("同じブラウザで新しいタブを開く → 新しいタブもホームに園を表示し、get-session は authenticated（撮影はもとのタブ）", { screen: "settings", fullPage: false });

  await expireSessions(user);
  const screenSession = page.waitForResponse((response) => new URL(response.url()).pathname === SESSION_PATH);
  await page.reload();
  const expiredStatus = (await screenSession).status();
  await waitSignedOut(page);
  expect(expiredStatus === 401, `期限を過ぎた Session で画面が受けた get-session は 401 のはず: ${expiredStatus}`);
  expect((await sessionCookies(context)).length === 0, "期限切れを返した get-session は Session Cookie を消すはず");
  const afterExpiry = await sessionStatus(page);
  expect(afterExpiry.httpStatus === 200 && afterExpiry.status === "signed_out", `期限切れの後の get-session は signed_out のはず: ${JSON.stringify(afterExpiry)}`);
  expect(await page.getByText(user.garden.name).count() === 0, "期限切れの後の settings に園の名前が残った");
  await step("Session の作成と最終利用を30日より前にずらす → settings を再読み込み → 画面の get-session は 401 で Cookie を消し、ログインの案内だけを表示", { screen: "settings", fullPage: false });

  for (const path of ["/", "/ai/mail", "/members"]) {
    await page.goto(path);
    await waitSignedOut(page);
    expect(await page.getByText(user.garden.name).count() === 0, `期限切れの後の ${path} に園の名前が残った`);
  }
  await step("期限切れの後に home・mail・members を直接開く → どれもログインの案内だけ", { screen: "home", fullPage: false });

  expect(await login(user) === 200, "期限切れの後のログインに失敗した");
  await signedInHome();
  const signedIn = await sessionCookies(context);
  expect(signedIn.length === 1, `ログインし直した後の Session Cookie が1つでない: ${signedIn.length}`);
  const [stolen] = signedIn;
  await logout();
  expect((await sessionCookies(context)).length === 0, "ログアウトは Session Cookie を消すはず");
  await context.addCookies([stolen]);
  const replayed = await sessionStatus(page);
  expect(replayed.httpStatus === 200 && replayed.status === "signed_out", `ログアウト前の Session Cookie を戻しても signed_out のはず: ${JSON.stringify(replayed)}`);
  await page.goto("/settings");
  await waitSignedOut(page);
  await step("ログアウトの前の Session Cookie を戻して settings を開く → サーバー側でも終わっていて、ログインの案内だけ", { screen: "settings", fullPage: false });

  await context.addCookies([{ ...stolen, value: "verify-only-not-a-session.invalid-signature" }]);
  const forged = await sessionStatus(page);
  expect(forged.httpStatus === 200 && forged.status === "signed_out", `作った Session Cookie の get-session は signed_out のはず: ${JSON.stringify(forged)}`);
  await page.goto("/");
  await waitSignedOut(page);
  await step("でたらめな値の Session Cookie で home を開く → ログインの案内だけ", { screen: "home", fullPage: false });
}
