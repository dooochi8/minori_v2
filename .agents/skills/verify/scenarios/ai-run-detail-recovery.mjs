export const feature = "ai-results";
export const screens = ["run", "runs"];

const MISSING_RUN = "/runs/run-does-not-exist";

export default async function aiRunDetailRecovery({ page, step, login, seed, joinGarden, expect }) {
  const user = await seed({ verified: true, garden: "検証あおば園", role: "owner" });
  expect(await login(user) === 200, "ログインに失敗した");
  await page.getByText("SIGNED IN", { exact: true }).waitFor();

  const detailRequest = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/v1/ai-runs/run-does-not-exist");
  await page.goto(MISSING_RUN);
  const detailResponse = await detailRequest;
  expect(detailResponse.status() === 404, `所属が1園なら詳細を問い合わせ、存在しない結果は404になるはず: ${detailResponse.status()}`);
  await page.getByRole("heading", { name: "AI結果の詳細", level: 1 }).waitFor();
  await page.getByRole("alert").getByRole("heading", { name: "AI結果が見つかりません", exact: true }).waitFor();
  expect(await page.getByRole("button", { name: "もう一度取得する" }).count() === 0, "結果がないときは再取得ボタンを出さないはず");
  await step("園の指定なし・所属1園 → その園で問い合わせ、結果なしと一覧へのリンク", { screen: "run" });

  await page.getByRole("link", { name: "← AI結果の一覧へ", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/runs");
  await page.getByRole("heading", { name: "AI結果", level: 1 }).waitFor();
  await step("リンク「← AI結果の一覧へ」→ runs", { screen: "runs" });

  await page.goto(`${MISSING_RUN}?organizationId=org-not-a-member`);
  await page.getByRole("alert").getByRole("heading", { name: "この園のAI結果は表示できません", exact: true }).waitFor();
  await page.getByRole("link", { name: "← AI結果の一覧へ", exact: true }).waitFor();
  await step("所属していない園を指定 → 表示できないと一覧へのリンク", { screen: "run" });

  joinGarden(user, { garden: "検証わかば園", role: "member" });
  await page.goto(MISSING_RUN);
  await page.getByRole("alert").getByRole("heading", { name: "どの園のAI結果か分かりません", exact: true }).waitFor();
  await page.getByRole("link", { name: "← AI結果の一覧へ", exact: true }).waitFor();
  expect(await page.getByText(/Session/u).count() === 0, "詳細画面に内部用語 Session を出さないはず");
  await step("園の指定なし・所属2園 → どの園か分からないと一覧へのリンク", { screen: "run" });
}
