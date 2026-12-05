export const feature = "settings-usage";
export const screens = ["settings", "usage", "home"];

const GARDEN = "検証つばき園";

export default async function usageEmpty({ page, step, login, seed, expect }) {
  const owner = await seed({ verified: true, garden: GARDEN, role: "owner" });
  expect(await login(owner) === 200, "記録のない園の owner のログインに失敗した");
  await page.getByText("SIGNED IN", { exact: true }).waitFor();

  await page.goto("/settings");
  await page.getByRole("heading", { name: "設定", exact: true }).waitFor();
  const usageResponse = page.waitForResponse((response) => response.url().endsWith(`/organizations/${owner.garden.organizationId}/usage`));
  await page.getByRole("link", { name: "利用状況を確認する" }).click();
  const response = await usageResponse;
  expect(response.status() === 200, `利用状況APIは200を返すはず: ${response.status()}`);
  const usage = await page.evaluate(async (path) => (await fetch(path, { credentials: "same-origin", cache: "no-store" })).json(), new URL(response.url()).pathname);
  expect(usage.data_state === "not_recorded" && usage.balances.length === 0, `新しい園に記録があってはいけない: ${JSON.stringify(usage)}`);

  await page.getByRole("heading", { name: "この園では今月まだ AI App が使われていません", exact: true }).waitFor();
  await page.getByText("AI App を使うと、今月の利用枠と原価がここに表示されます。", { exact: true }).waitFor();
  expect(await page.getByRole("heading", { name: "利用者クレジット" }).count() === 0, "記録がない月にクレジットの見出しを出さない");
  expect(await page.getByText(/原価の合計|残り|\d ?円/u).count() === 0, "記録がない月に金額や残りを出さない");
  await step("設定の「利用状況を確認する」→ 記録がない月の説明とAI Appへの導線", { screen: "usage" });

  await page.getByRole("link", { name: "AI App を選ぶ", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await page.getByRole("heading", { name: /おかえりなさい/u }).waitFor();
  await step("リンク「AI App を選ぶ」→ home", { screen: "home" });
}
