import { randomUUID } from "node:crypto";

export const feature = "auth";
export const screens = ["register", "login"];

export default async function authRegisterUnverified({ page, context, step, expect }) {
  const email = `verify-${randomUUID()}@example.invalid`;
  const password = "verify-only-password-123";
  await page.goto("/register");
  await page.getByRole("heading", { name: "アカウントを作成", exact: true }).waitFor();
  await step("登録画面を開く", { screen: "register" });

  await page.getByLabel("お名前", { exact: true }).fill("検証ユーザー");
  await page.getByLabel("メールアドレス", { exact: true }).fill(email);
  await page.getByLabel("パスワード", { exact: true }).fill(password);
  await page.getByRole("button", { name: "確認待ちアカウントを作成", exact: true }).click();
  await page.getByRole("alert").filter({ hasText: "利用規約とプライバシーポリシーの最新版に同意してください。" }).waitFor();
  await step("register › 同意なしの送信を拒否", { screen: "register" });
  await page.getByRole("checkbox", { name: "利用規約とプライバシーポリシーに同意します" }).check();
  const registration = page.waitForResponse((response) => response.url().endsWith("/api/auth/sign-up/email") && response.request().method() === "POST");
  await page.getByRole("button", { name: "確認待ちアカウントを作成", exact: true }).click();
  const registrationStatus = (await registration).status();
  expect(registrationStatus === 202, `登録APIは202を返すはず: ${registrationStatus}`);
  await page.getByRole("status").filter({ hasText: "登録を受け付けました" }).waitFor();
  await step("register › ボタン「確認待ちアカウントを作成」→ 受付を表示", { screen: "register" });

  await page.getByRole("link", { name: "ログイン", exact: true }).click();
  await page.getByRole("heading", { name: "ログイン", exact: true }).waitFor();
  await page.getByLabel("メールアドレス", { exact: true }).fill(email);
  await page.getByLabel("パスワード", { exact: true }).fill(password);
  const signIn = page.waitForResponse((response) => response.url().endsWith("/api/auth/sign-in/email") && response.request().method() === "POST");
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  const signInStatus = (await signIn).status();
  expect(signInStatus === 403, `未確認アカウントのログインは403のはず: ${signInStatus}`);
  await page.getByRole("alert").waitFor();
  const cookies = (await context.cookies()).filter((cookie) => cookie.name.includes("session"));
  expect(cookies.length === 0, `Session Cookie が発行されてはいけない: ${cookies.map((cookie) => cookie.name).join(",")}`);
  await step("login › ボタン「ログイン」→ 未確認のため拒否", { screen: "login" });
}
