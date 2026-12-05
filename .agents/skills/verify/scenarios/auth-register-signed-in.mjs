export const feature = "auth";
export const screens = ["register", "home"];

export default async function authRegisterSignedIn({ page, step, login, account, options, expect }) {
  const user = account(options.as);
  expect(user.verified, "seed-user --verified で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await page.getByText("SIGNED IN", { exact: true }).waitFor();

  await page.goto("/register");
  const panel = page.getByRole("region", { name: `${user.name}さん`, exact: true });
  await panel.getByText("ログイン中", { exact: true }).waitFor();
  await panel.getByText(user.email, { exact: true }).waitFor();
  expect(await page.getByRole("heading", { name: "アカウントを作成", exact: true }).count() === 0, "ログイン済みなのに登録フォームが出ている");
  expect(await page.getByRole("button", { name: "確認待ちアカウントを作成", exact: true }).count() === 0, "ログイン済みなのに登録ボタンが出ている");
  expect(await panel.getByRole("link", { name: "ログイン画面", exact: true }).getAttribute("href") === "/login", "ログアウトの案内が /login を指していない");
  await step("ログイン済みで /register を開く → ログイン中の案内を表示", { screen: "register" });

  await panel.getByRole("link", { name: "ホームへ進む", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await page.getByRole("heading", { name: /おかえりなさい。/u }).waitFor();
  await step("register › リンク「ホームへ進む」→ home を表示", { screen: "home" });
}
