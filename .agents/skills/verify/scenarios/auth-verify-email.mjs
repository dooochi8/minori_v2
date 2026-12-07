import { randomUUID } from "node:crypto";

export const feature = "auth";
export const screens = ["register", "verify-email", "login"];

export default async function authVerifyEmail({ page, context, run, step, login, outbox, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const user = { email: `verify-${randomUUID()}@example.invalid`, password: "verify-only-password-123" };
  await page.goto("/register");
  await page.getByLabel("お名前", { exact: true }).fill("確認ユーザー");
  await page.getByLabel("メールアドレス", { exact: true }).fill(user.email);
  await page.getByLabel("パスワード", { exact: true }).fill(user.password);
  await page.getByRole("checkbox", { name: "利用規約とプライバシーポリシーに同意します" }).check();
  const registration = page.waitForResponse((response) => response.url().endsWith("/api/auth/sign-up/email") && response.request().method() === "POST");
  await page.getByRole("button", { name: "確認待ちアカウントを作成", exact: true }).click();
  const registrationStatus = (await registration).status();
  expect(registrationStatus === 202, `登録APIは202を返すはず: ${registrationStatus}`);
  await page.getByRole("status").filter({ hasText: "登録を受け付けました" }).waitFor();
  await step("register › ボタン「確認待ちアカウントを作成」→ 受付を表示", { screen: "register" });

  const link = await outbox("verification", user.email);
  expect(link.startsWith("/verify-email?"), `確認リンクは /verify-email のはず: ${link}`);
  await page.goto(link);
  await page.getByRole("heading", { name: "メールアドレスを確認", exact: true }).waitFor();
  await step("受信箱の確認リンクを開く", { screen: "verify-email" });

  const verification = page.waitForResponse((response) => response.url().endsWith("/api/auth/verify-email") && response.request().method() === "POST");
  await page.getByRole("button", { name: "メールアドレスを確認する", exact: true }).click();
  const verificationStatus = (await verification).status();
  expect(verificationStatus === 200, `確認APIは200を返すはず: ${verificationStatus}`);
  await page.getByRole("status").filter({ hasText: "確認が完了しました" }).waitFor();
  const cookies = (await context.cookies()).filter((cookie) => cookie.name.includes("session"));
  expect(cookies.length === 0, `確認だけで Session Cookie が発行されてはいけない: ${cookies.map((cookie) => cookie.name).join(",")}`);
  await step("verify-email › ボタン「メールアドレスを確認する」→ 確認完了", { screen: "verify-email" });

  const reuse = await page.request.post("/api/auth/verify-email", { data: { token: new URL(link, run.webOrigin).searchParams.get("token"), returnTo: "/" }, headers: { origin: run.webOrigin } });
  expect(reuse.status() >= 400, `確認リンクは1回だけ使えるはず: ${reuse.status()}`);

  const signInStatus = await login(user);
  expect(signInStatus === 200, `確認後のログインは200のはず: ${signInStatus}`);
  await page.getByText("SIGNED IN", { exact: true }).waitFor();
  await step("login › ボタン「ログイン」→ 確認済みとしてログイン", { screen: "login" });
}
