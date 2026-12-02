export const feature = "home-shell";
export const screens = ["not-found", "home"];

export default async function unmatchedUrl({ page, step, login, account, options, expect }) {
  await page.goto("/does-not-exist");
  await page.getByRole("heading", { name: "ページが見つかりません", exact: true }).waitFor();
  expect(await page.title() === "ページが見つかりません | minori", `タイトルが違う: ${await page.title()}`);
  expect(await page.getByText("404 Not Found").count() === 0, "React Router の既定の 404 が出ている");
  await step("未ログインで /does-not-exist → not-found を表示", { screen: "not-found" });

  await page.getByRole("link", { name: "ホームへ戻る" }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await page.getByRole("link", { name: "ログイン", exact: true }).waitFor();
  await step("リンク「ホームへ戻る」→ 未ログインの入口を表示", { screen: "home" });

  await page.goto("/ai/unlimited");
  await page.getByRole("heading", { name: "minori AIは準備中です", exact: true }).waitFor();
  expect(await page.title() === "minori AIは準備中です | minori", `タイトルが違う: ${await page.title()}`);
  await step("未ログインで /ai/unlimited → 準備中を表示", { screen: "not-found" });

  const user = account(options.as);
  expect(user.verified, "seed-user --verified で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await page.getByText("SIGNED IN", { exact: true }).waitFor();

  await page.goto("/runs/a/b");
  await page.getByRole("heading", { name: "ページが見つかりません", exact: true }).waitFor();
  expect(await page.getByText(user.email).count() === 0, "一致しないURLの画面に利用者のメールアドレスが出ている");
  await step("ログイン後に /runs/a/b → not-found を表示", { screen: "not-found" });

  await page.getByRole("link", { name: "ホームへ戻る" }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await page.getByRole("heading", { name: /おかえりなさい。/u }).waitFor();
  await step("リンク「ホームへ戻る」→ home を表示", { screen: "home" });
}
