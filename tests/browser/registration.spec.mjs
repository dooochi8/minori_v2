import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

async function finalScreen(page, testInfo, name) {
  const file = testInfo.outputPath(`${name}.png`);
  await page.screenshot({ path: file, fullPage: true });
  await testInfo.attach(name, { path: file, contentType: "image/png" });
}

test("登録を受け付け、未確認のアカウントのログインを拒否する", async ({ page, context }, testInfo) => {
  const email = `evidence-${randomUUID()}@example.invalid`;
  const password = "evidence-only-password-123";
  await page.goto("/register");
  await expect(page.getByRole("heading", { name: "アカウントを作成", exact: true })).toBeVisible();
  await page.getByLabel("お名前", { exact: true }).fill("録画用ユーザー");
  await page.getByLabel("メールアドレス", { exact: true }).fill(email);
  await page.getByLabel("パスワード", { exact: true }).fill(password);
  const registration = page.waitForResponse((response) => response.url().endsWith("/api/auth/sign-up/email") && response.request().method() === "POST");
  await page.getByRole("button", { name: "確認待ちアカウントを作成", exact: true }).click();
  expect((await registration).status()).toBe(202);
  await expect(page.getByRole("status")).toContainText("登録を受け付けました");
  await expect(page.getByRole("status")).toContainText("配送は現在準備中");
  await finalScreen(page, testInfo, "registration-accepted");
  await page.getByRole("link", { name: "ログイン", exact: true }).click();
  await page.getByLabel("メールアドレス", { exact: true }).fill(email);
  await page.getByLabel("パスワード", { exact: true }).fill(password);
  const signIn = page.waitForResponse((response) => response.url().endsWith("/api/auth/sign-in/email") && response.request().method() === "POST");
  await page.getByRole("button", { name: "ログイン", exact: true }).click();
  expect((await signIn).status()).toBe(403);
  await expect(page.getByRole("alert")).toContainText("確認状態を確認してください");
  expect((await context.cookies()).filter((cookie) => cookie.name.includes("session"))).toHaveLength(0);
  await finalScreen(page, testInfo, "unverified-login-rejected");
});

test("未ログインのホームから登録へ進み、不正なメール入力を拒否する", async ({ page }, testInfo) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: "ログイン", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "ログイン", exact: true }).click();
  await expect(page.getByRole("heading", { name: "ログイン", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "新規登録", exact: true }).click();
  await page.getByLabel("お名前", { exact: true }).fill("入力確認用ユーザー");
  await page.getByLabel("メールアドレス", { exact: true }).fill("invalid-email");
  await page.getByLabel("パスワード", { exact: true }).fill("evidence-only-password-123");
  await page.getByRole("button", { name: "確認待ちアカウントを作成", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("メールアドレスの形式を確認してください。");
  await expect(page.getByRole("status")).toHaveCount(0);
  await finalScreen(page, testInfo, "invalid-email-rejected");
});
