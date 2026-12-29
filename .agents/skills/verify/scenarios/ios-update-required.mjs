import { DRIVE_IOS_MIN_APP_RELEASE, DRIVE_IOS_RELEASES } from "./support/ios-release.mjs";

export const feature = "auth";
export const screens = ["login", "register", "home"];

const SESSION_PATH = "/api/auth/get-session";
const GATE_HEADING = "新しい版があります";
const GATE_ALERT = "この版のままでは使えません。TestFlight で minori を更新してください。";

async function openWithSession(page, path) {
  const session = page.waitForResponse((response) => new URL(response.url()).pathname === SESSION_PATH);
  await page.goto(path);
  return (await session).status();
}

async function expectGate(page, expect, situation) {
  await page.getByRole("heading", { name: GATE_HEADING }).waitFor();
  const alert = (await page.getByRole("alert").textContent())?.trim();
  expect(alert === GATE_ALERT, `${situation}で更新の案内の文が違う: ${alert}`);
  const controls = await page.locator("main").getByRole("link").count() + await page.locator("main").getByRole("button").count() + await page.locator("main").getByRole("textbox").count();
  expect(controls === 0, `${situation}で更新の案内のほかに操作できる要素が ${controls} 件出た`);
  expect(await page.getByRole("navigation").count() === 0, `${situation}でナビが出た`);
}

export default async function iosUpdateRequired({ page, step, seed, login, signedInHome, expect }) {
  expect(await openWithSession(page, "/login") === 200, "版なし（Web）の get-session が 200 でない");
  await page.getByRole("button", { name: "ログイン", exact: true }).waitFor();
  await step(`下限 ${DRIVE_IOS_MIN_APP_RELEASE} の API に版なし（Web）で /login を開く → get-session 200、ログインのフォームが出る`, { screen: "login", fullPage: false });

  await page.setExtraHTTPHeaders(DRIVE_IOS_RELEASES.stale);
  expect(await openWithSession(page, "/login") === 403, "下限より古い版の get-session が 403 でない");
  await expectGate(page, expect, "古い版の /login ");
  await step("下限より古い版（1.2 (29)）で /login を開く → get-session 403、見出し「新しい版があります」と TestFlight での更新の案内だけが出る", { screen: "login", fullPage: false });

  expect(await openWithSession(page, "/register") === 403, "下限より古い版の /register の get-session が 403 でない");
  await expectGate(page, expect, "古い版の /register ");
  await step("古い版で /register を開く → 登録フォームを出さず、同じ更新の案内", { screen: "register", fullPage: false });

  const user = await seed({ verified: true, name: "版 検証" });
  await page.setExtraHTTPHeaders(DRIVE_IOS_RELEASES.current);
  expect(await openWithSession(page, "/login") === 200, "下限と同じ版の get-session が 200 でない");
  await page.getByLabel("メールアドレス", { exact: true }).fill(user.email);
  await page.getByLabel("パスワード", { exact: true }).fill(user.password);
  await page.setExtraHTTPHeaders(DRIVE_IOS_RELEASES.stale);
  const rejected = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/auth/sign-in/email");
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  expect((await rejected).status() === 403, "フォームを開いた後に古い版になったログインの送信が 403 でない");
  await expectGate(page, expect, "ログインの送信で古い版と分かったとき");
  await step("下限と同じ版でフォームを開き、送信の前に古い版（1.2 (29)）へ替えてログインする → 送信が 403、パスワードの入力を消して更新の案内に替わる", { screen: "login", fullPage: false });

  await page.setExtraHTTPHeaders(DRIVE_IOS_RELEASES.current);
  expect(await login(user) === 200, "下限と同じ版でログインできない");
  await signedInHome();
  await step("下限と同じ版（1.2 (30)）でログインする → ホームへ移る", { screen: "home", fullPage: false });

  await page.setExtraHTTPHeaders(DRIVE_IOS_RELEASES.stale);
  expect(await openWithSession(page, "/") === 403, "ログイン済みの古い版の get-session が 403 でない");
  await expectGate(page, expect, "ログイン済みの古い版のホーム");
  await step("ログインしたまま古い版で / を開く → ホームとナビを出さず、更新の案内だけ", { screen: "home", fullPage: false });

  await page.setExtraHTTPHeaders(DRIVE_IOS_RELEASES.current);
  expect(await openWithSession(page, "/") === 200, "更新した版の get-session が 200 でない");
  await signedInHome();
  await step("更新した版（1.2 (30)）で / を開き直す → ログインしたままホームに戻る", { screen: "home", fullPage: false });
}
