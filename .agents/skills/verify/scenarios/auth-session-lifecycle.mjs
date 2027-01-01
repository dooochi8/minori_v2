import { watchApi } from "./support/api-requests.mjs";
import { SESSION_PATH, readSession } from "./support/session.mjs";
import { withNewTab } from "./support/tabs.mjs";

export const feature = "auth";
export const screens = ["settings", "home", "login"];

const SIGNED_OUT_HEADING = "毎日のことばを、安心して育てる。";
const SESSION_COOKIE = /session_token$/u;
const SIGN_OUT_ROUTE = "**/api/auth/sign-out";
const CONSENTS_ROUTE = "**/api/v1/consents";

async function sessionCookies(context) {
  return (await context.cookies()).filter((cookie) => SESSION_COOKIE.test(cookie.name));
}

async function waitSettings(page, garden) {
  await page.getByRole("heading", { name: "設定", exact: true }).waitFor();
  await page.getByText(garden.name).first().waitFor();
}

async function waitSignedOut(page) {
  await page.getByRole("heading", { name: SIGNED_OUT_HEADING }).waitFor();
  await page.getByRole("link", { name: "ログイン", exact: true }).first().waitFor();
}

async function signOutWhileSettingsLoad(page) {
  const sessionEnded = Promise.withResolvers();
  const screenLeft = Promise.withResolvers();
  const loads = [];
  await page.route(CONSENTS_ROUTE, async (route) => {
    await sessionEnded.promise;
    const answer = await route.fetch();
    loads.push(answer.status());
    await route.fulfill({ response: answer }).catch(() => undefined);
  });
  await page.route(SIGN_OUT_ROUTE, async (route) => {
    const answer = await route.fetch();
    sessionEnded.resolve();
    await screenLeft.promise;
    await route.fulfill({ response: answer });
  });
  await page.goto("/settings");
  const leave = async () => {
    try {
      await page.getByRole("button", { name: "この端末からログアウト", exact: true }).click();
      await waitSignedOut(page);
    } finally {
      sessionEnded.resolve();
      screenLeft.resolve();
    }
  };
  const [answered] = await Promise.all([
    page.waitForResponse((response) => new URL(response.url()).pathname === "/api/auth/sign-out"),
    leave(),
  ]);
  const signOutStatus = answered.status();
  await page.unroute(SIGN_OUT_ROUTE);
  await page.unroute(CONSENTS_ROUTE);
  return { signOutStatus, loads };
}

export default async function authSessionLifecycle({ page, context, step, login, signedInHome, seed, expireSessions, note, expect }) {
  const changeAfterAnswers = await watchApi(context);
  const user = await seed({ verified: true, garden: "検証すみれ園", role: "owner", name: "検証 Session" });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  await page.goto("/settings");
  await waitSettings(page, user.garden);
  await page.reload();
  await waitSettings(page, user.garden);
  const restored = await readSession(page);
  expect(restored.httpStatus === 200 && restored.status === "authenticated", `再読み込み後の get-session が authenticated でない: ${JSON.stringify(restored)}`);
  await step("settings を再読み込み → ログインしたまま、選んだ園の設定を表示（Session の復元）", { screen: "settings", fullPage: false });

  const { secondTabSession, secondTabPath } = await withNewTab(context, async (secondTab) => {
    await secondTab.goto("/");
    await secondTab.locator("#home-title").waitFor();
    await secondTab.getByText(user.garden.name).first().waitFor();
    return { secondTabSession: await readSession(secondTab), secondTabPath: new URL(secondTab.url()).pathname };
  });
  expect(secondTabSession.status === "authenticated", `新しいタブの get-session が authenticated でない: ${JSON.stringify(secondTabSession)}`);
  note("同じブラウザの新しいタブ", [`${secondTabPath} を開くと見出し #home-title と園「${user.garden.name}」を表示し、get-session は ${secondTabSession.status}`]);

  await page.goto("about:blank");
  await changeAfterAnswers(expireSessions, user);
  const screenSession = page.waitForResponse((response) => new URL(response.url()).pathname === SESSION_PATH);
  await page.goto("/settings");
  const expiredStatus = (await screenSession).status();
  await waitSignedOut(page);
  expect(expiredStatus === 401, `期限を過ぎた Session で画面が受けた get-session は 401 のはず: ${expiredStatus}`);
  expect((await sessionCookies(context)).length === 0, "期限切れを返した get-session は Session Cookie を消すはず");
  const afterExpiry = await readSession(page);
  expect(afterExpiry.httpStatus === 200 && afterExpiry.status === "signed_out", `期限切れの後の get-session は signed_out のはず: ${JSON.stringify(afterExpiry)}`);
  expect(await page.getByText(user.garden.name).count() === 0, "期限切れの後の settings に園の名前が残った");
  await step("Session の作成と最終利用を API の期限より前にずらして settings を開き直す → 画面の get-session は 401 で Cookie を消し、ログインの案内だけを表示", { screen: "settings", fullPage: false });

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
  const late = await signOutWhileSettingsLoad(page);
  expect(late.signOutStatus === 200, `ログアウトの応答は200のはず: ${late.signOutStatus}`);
  expect(late.loads.length > 0 && late.loads.every((status) => status === 401), `ログアウトの後に API へ届いた設定画面の読み込みは401のはず: ${late.loads.join(", ")}`);
  await page.getByRole("status").filter({ hasText: "ログアウトしました。" }).waitFor();
  await step("設定画面の読み込みが終わる前に「この端末からログアウト」→ 読み込みの401が先に届いても「ログアウトしました。」", { screen: "settings", fullPage: false });
  expect((await sessionCookies(context)).length === 0, "ログアウトは Session Cookie を消すはず");
  await context.addCookies([stolen]);
  const replayed = await readSession(page);
  expect(replayed.httpStatus === 200 && replayed.status === "signed_out", `ログアウト前の Session Cookie を戻しても signed_out のはず: ${JSON.stringify(replayed)}`);
  await page.goto("/settings");
  await waitSignedOut(page);
  await step("ログアウトの前の Session Cookie を戻して settings を開く → サーバー側でも終わっていて、ログインの案内だけ", { screen: "settings", fullPage: false });

  await context.addCookies([{ ...stolen, value: "verify-only-not-a-session.invalid-signature" }]);
  const forged = await readSession(page);
  expect(forged.httpStatus === 200 && forged.status === "signed_out", `作った Session Cookie の get-session は signed_out のはず: ${JSON.stringify(forged)}`);
  await page.goto("/");
  await waitSignedOut(page);
  await step("でたらめな値の Session Cookie で home を開く → ログインの案内だけ", { screen: "home", fullPage: false });
}
