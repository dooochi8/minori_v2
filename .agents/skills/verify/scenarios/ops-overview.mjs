export const feature = "ops-console";
export const screens = ["ops"];

const GARDEN = "検証かえで園";

async function overviewStatus(page) {
  return page.evaluate(async () => (await fetch("/api/v1/ops/overview", { credentials: "same-origin", cache: "no-store" })).status);
}

export default async function opsOverview({ page, context, step, login, seed, grantOperator, expect }) {
  await context.clearCookies();
  await page.goto("/ops");
  await page.getByRole("heading", { name: "ページが見つかりません", level: 1 }).waitFor();
  expect(await overviewStatus(page) === 404, "未ログインの運営 API は404のはず");
  await step("ops › 未ログインでは「ページが見つかりません」、API も404", { screen: "ops" });

  const owner = await seed({ verified: true, garden: GARDEN, role: "owner", name: "検証 園長" });
  expect(await login(owner) === 200, "owner のログインに失敗した");
  await page.goto("/ops");
  await page.getByRole("heading", { name: "ページが見つかりません", level: 1 }).waitFor();
  expect(await overviewStatus(page) === 404, "owner の運営 API は404のはず");
  expect(await page.getByRole("heading", { name: "運営", exact: true }).count() === 0, "owner に運営画面を出さない");
  await step("ops › 園の owner でも「ページが見つかりません」、API も404", { screen: "ops" });

  const operator = await seed({ verified: true, name: "検証 運営" });
  grantOperator(operator);
  await context.clearCookies();
  expect(await login(operator) === 200, "運営者のログインに失敗した");
  await page.goto("/ops");
  await page.getByRole("heading", { name: "運営", exact: true, level: 1 }).waitFor();
  const organizations = page.getByRole("region", { name: "園" });
  await organizations.getByRole("rowheader", { name: `${GARDEN} ${owner.garden.organizationId}` }).waitFor();
  const users = page.getByRole("region", { name: "ユーザーと所属" });
  await users.getByRole("rowheader", { name: new RegExp(owner.email, "u") }).waitFor();
  await page.getByRole("heading", { name: /^エラー分類/u }).waitFor();
  const audit = page.getByRole("region", { name: "監査ログ" });
  await audit.getByText("ops.overview.view", { exact: true }).first().waitFor();
  await step("ops › 運営者は園・ユーザーと所属・エラー分類・監査ログを見られ、開いたことが監査ログに残る", { screen: "ops" });

  const before = await audit.getByText("ops.overview.view", { exact: true }).count();
  await page.getByRole("button", { name: "最新の情報を取得", exact: true }).click();
  await page.getByRole("heading", { name: "運営", exact: true, level: 1 }).waitFor();
  await audit.getByText("ops.overview.view", { exact: true }).nth(before).waitFor();
  await step("ops › ボタン「最新の情報を取得」で閲覧の監査が1行増える", { screen: "ops" });
}
