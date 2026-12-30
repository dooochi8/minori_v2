import { waitOutServerLimit } from "./support/server-limit.mjs";
import { totp, wrongCode } from "./support/totp.mjs";

export const feature = "auth";
export const screens = ["login", "settings", "home"];

const SIGN_IN_PATH = "/api/auth/sign-in/email";
const ENABLE_PATH = "/api/auth/two-factor/enable";
const VERIFY_CODE_PATH = "/api/auth/two-factor/verify-totp";
const REJECTIONS_BEFORE_LIMIT = 3;

async function submit(page, button, path) {
  const answered = page.waitForResponse((response) => response.url().endsWith(path));
  await page.getByRole("button", { name: button, exact: true }).click();
  return answered;
}

export default async function authSignInLimit({ page, context, step, login, signedInHome, seed, expect }) {
  const user = await seed({ verified: true, name: "回数 検証" });
  const alert = page.getByRole("alert");
  const limitedSeconds = async (limited) => {
    expect(limited.status() === 429, `続けて4回目は429のはず: ${limited.status()}`);
    await alert.filter({ hasText: "10秒ほど待ってから、もう一度お試しください。" }).waitFor();
    const seconds = Number(limited.headers()["retry-after"]);
    expect(seconds >= 1 && seconds <= 10, `待つ秒数は1〜10のはず: ${seconds}`);
    return seconds;
  };

  expect((await login({ email: user.email, password: `${user.password}-wrong` })) === 401, "違うパスワードは401のはず");
  await alert.filter({ hasText: "パスワード、または確認状態を確認してください。" }).waitFor();
  await step("login › 違うパスワード → パスワードの確認を案内", { screen: "login" });

  for (let attempt = 1; attempt < REJECTIONS_BEFORE_LIMIT; attempt += 1) {
    const rejected = await submit(page, "ログイン", SIGN_IN_PATH);
    expect(rejected.status() === 401, `違うパスワードは401のはず: ${rejected.status()}`);
  }
  const passwordField = page.getByLabel("パスワード", { exact: true });
  await passwordField.fill(user.password);
  const signInWait = await limitedSeconds(await submit(page, "ログイン", SIGN_IN_PATH));
  expect((await alert.textContent())?.includes("パスワード") === false, "正しいパスワードの人へ、パスワードの誤りと案内してはいけない");
  expect((await passwordField.inputValue()) === user.password, "待ったあとに押し直せるよう、入力は残るはず");
  await step("login › 続けて4回目は正しいパスワードでも止め、10秒待つよう案内", { screen: "login" });

  await waitOutServerLimit(page, signInWait * 1_000);
  expect((await submit(page, "ログイン", SIGN_IN_PATH)).status() === 200, "待ったあとは同じ入力でログインできるはず");
  await signedInHome();
  await step("login › 待って押し直す → home へ自動で移る", { screen: "home" });

  await page.goto("/settings");
  const card = page.getByRole("region", { name: "2段階認証" });
  const currentPassword = card.getByLabel("現在のパスワード", { exact: true });
  for (let attempt = 0; attempt < REJECTIONS_BEFORE_LIMIT; attempt += 1) {
    await currentPassword.fill(`${user.password}-wrong`);
    const rejected = await submit(page, "2段階認証を設定する", ENABLE_PATH);
    expect(rejected.status() === 403, `違うパスワードは403のはず: ${rejected.status()}`);
  }
  await currentPassword.fill(user.password);
  const enableWait = await limitedSeconds(await submit(page, "2段階認証を設定する", ENABLE_PATH));
  expect((await currentPassword.inputValue()) === user.password, "待ったあとに押し直せるよう、入力は残るはず");
  await step("settings › 2段階認証の設定も続けて4回目は止め、入力を残して待つよう案内", { screen: "settings" });

  await waitOutServerLimit(page, enableWait * 1_000);
  await submit(page, "2段階認証を設定する", ENABLE_PATH);
  const setupKey = ((await card.getByLabel("設定キー").textContent()) ?? "").trim();
  await card.getByLabel("認証アプリの6桁のコード", { exact: true }).fill(totp(setupKey));
  await card.getByRole("button", { name: "コードを確認して有効にする", exact: true }).click();
  await card.getByRole("status").filter({ hasText: "2段階認証を有効にしました" }).waitFor();
  await context.clearCookies();
  expect((await login(user)) === 200, "パスワードの確認は200のはず");

  const codeField = page.getByLabel("認証アプリの6桁のコード", { exact: true });
  await codeField.fill(wrongCode(setupKey));
  for (let attempt = 0; attempt < REJECTIONS_BEFORE_LIMIT; attempt += 1) {
    const rejected = await submit(page, "確認してログイン", VERIFY_CODE_PATH);
    expect(rejected.status() === 401, `違うコードは401のはず: ${rejected.status()}`);
    await alert.filter({ hasText: "コードが正しくありません" }).waitFor();
  }
  await codeField.fill(totp(setupKey, Date.now() + 30_000));
  const codeWait = await limitedSeconds(await submit(page, "確認してログイン", VERIFY_CODE_PATH));
  await page.getByRole("heading", { name: "2段階認証", exact: true }).waitFor();
  await step("login › 6桁コードも続けて4回目は止め、同じ画面で待つよう案内", { screen: "login" });

  await waitOutServerLimit(page, codeWait * 1_000);
  await codeField.fill(totp(setupKey, Date.now() + 30_000));
  expect((await submit(page, "確認してログイン", VERIFY_CODE_PATH)).status() === 200, "待ったあとは正しいコードで入れるはず");
  await signedInHome();
  await step("login › 待って正しいコード → home へ自動で移る", { screen: "home" });
}
