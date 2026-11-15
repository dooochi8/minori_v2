export const feature = "home-shell";
export const screens = ["home", "settings"];

export default async function homeSignedIn({ page, step, login, account, options, expect }) {
  const user = account(options.as);
  expect(user.verified, "seed-user --verified で作った利用者が必要");
  const status = await login(user);
  expect(status === 200, `ログインAPIは200を返すはず: ${status}`);
  await page.getByText("SIGNED IN", { exact: true }).waitFor();
  await step("login › ボタン「ログイン」→ ログイン済みを表示", { screen: "login" });

  await page.getByRole("link", { name: "minori", exact: true }).first().click();
  await page.waitForURL((url) => url.pathname === "/");
  await page.getByRole("heading", { name: /おかえりなさい。/u }).waitFor();
  if (user.garden) await page.getByText(user.garden.name).first().waitFor();
  await step("リンク「minori」→ home を表示", { screen: "home" });

  const navigation = page.getByRole("navigation", { name: /メインナビゲーション|モバイルナビゲーション/u }).filter({ visible: true }).first();
  await navigation.getByRole("link", { name: "設定" }).click();
  await page.waitForURL((url) => url.pathname === "/settings");
  await page.getByRole("heading", { name: "設定", exact: true }).waitFor();
  await step("ナビ「設定」→ settings を表示", { screen: "settings" });
}
