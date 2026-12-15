export default async function ({ page, step }) {
  await page.goto("/login");
  await step("ログイン画面", { screen: "login" });
  await page.getByRole("button", { name: "存在しないボタン", exact: true }).click({ timeout: 2000 });
}
