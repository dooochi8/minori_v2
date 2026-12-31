import { COMPOSE_FILLS } from "./support/compose-inputs.mjs";
import { generateMail, share } from "./support/mail-share.mjs";

export const feature = "ops-console";
export const screens = ["nurie", "run", "mail", "shared-artifact", "settings", "ops"];

const GARDEN = "検証さざんか園";
const REASON = "ぬりえの線が細すぎて印刷できません";

const GRANTS_PATH = "/api/v1/ops/support-access-grants";

async function generateNurie(page) {
  await page.goto("/ai/nurie");
  await page.getByRole("heading", { name: "ぬりえの題材を入力", exact: true }).waitFor();
  await COMPOSE_FILLS.nurie(page);
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("button", { name: "ぬりえを生成", exact: true }).click();
  await page.getByRole("region", { name: /の生成結果$/u }).getByRole("img").waitFor({ timeout: 60_000 });
}

async function openLatestRun(page) {
  await page.goto("/runs");
  const latest = page.getByRole("list", { name: "AI実行履歴" }).getByRole("link").first();
  await latest.waitFor();
  const runId = (await latest.getAttribute("href")).split("?")[0].split("/").at(-1);
  await latest.click();
  return runId;
}

async function allow(region, { opener, code, reason, period }) {
  await region.getByRole("button", { name: opener, exact: true }).click();
  await region.getByLabel("担当者コード").fill(code);
  await region.getByLabel("相談の内容").fill(reason);
  await region.getByLabel("見られる期間").selectOption({ label: period });
  await region.getByRole("button", { name: "この内容で許可する", exact: true }).click();
  await region.getByRole("status").filter({ hasText: "まで、担当者が見られるようにしました。" }).waitFor();
}

export default async function opsSupportAccess({ page, context, run, step, login, signedInHome, seed, grantOperator, expireSupportGrants, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const owner = await seed({ verified: true, garden: GARDEN, role: "owner", name: "検証 園長" });
  const operator = await seed({ verified: true, name: "検証 運営" });
  await grantOperator(operator);
  const switchTo = async (user) => {
    await context.clearCookies();
    expect(await login(user) === 200, `${user.name} のログインに失敗した`);
    await signedInHome();
  };
  const support = page.getByRole("region", { name: "サポート閲覧" });
  const statusOf = (path) => page.evaluate(async (target) => (await fetch(target, { credentials: "same-origin", cache: "no-store" })).status, path);

  await switchTo(operator);
  await page.goto("/ops");
  await support.getByText("いま見られるものはありません。").waitFor();
  const code = await support.locator("code").innerText();
  await step("ops › 許可がなければ見られるものはなく、問い合わせの返信に書く自分の担当者コードが出る", { screen: "ops" });

  await switchTo(owner);
  await generateNurie(page);
  const runId = await openLatestRun(page);
  const consult = page.getByRole("region", { name: "サポートの閲覧許可" });
  await consult.getByRole("button", { name: "サポートに見せる", exact: true }).click();
  await consult.getByRole("button", { name: "この内容で許可する", exact: true }).click();
  await consult.getByRole("alert").filter({ hasText: "担当者コードを確認してください" }).waitFor();
  await consult.scrollIntoViewIfNeeded();
  await step("run › 担当者コードが空のまま許可しようとすると、直す所を伝える", { screen: "run" });
  await consult.getByRole("button", { name: "やめる", exact: true }).click();
  await allow(consult, { opener: "サポートに見せる", code, reason: REASON, period: "24時間" });
  await consult.getByText("まで見せています").waitFor();
  await consult.scrollIntoViewIfNeeded();
  await step("run › 担当者コード・相談の内容・期間を入れて許可すると、いつまで見せているかと取り消しが出る", { screen: "run" });

  await share(page, await generateMail(page, expect), "園内に共有", expect);
  await page.goto("/shared");
  await page.getByRole("list", { name: "園の共有一覧" }).getByRole("link").first().click();
  await page.waitForURL((url) => url.pathname.startsWith("/shared/"));
  const shareId = new URL(page.url()).pathname.split("/").at(-1);
  await allow(consult, { opener: "サポートに見せる", code, reason: "共有した文の崩れを見てほしい", period: "3日" });
  await consult.scrollIntoViewIfNeeded();
  await step("shared-artifact › 園の共有の詳細からも、期間を選んで見せられる", { screen: "shared-artifact" });

  await page.goto("/settings");
  const card = page.getByRole("region", { name: "サポートに見せている内容" });
  await card.getByText(REASON).waitFor();
  await allow(card, { opener: "園の設定をサポートに見せる", code, reason: "保持期間の設定を確かめてほしい", period: "7日" });
  expect(await card.getByRole("listitem").count() === 3, "設定の一覧に、出した許可が3件並ぶはず");
  await card.scrollIntoViewIfNeeded();
  await step("settings › 出した許可の一覧から行き先と期限が分かり、園の設定も見せられる", { screen: "settings" });

  await switchTo(operator);
  await page.goto("/ops");
  const openRun = support.getByRole("button", { name: `${GARDEN}：AI結果 ${runId} を開く`, exact: true });
  await openRun.click();
  const opened = support.getByRole("region", { name: new RegExp(`^${GARDEN}：AI結果（ぬりえ`, "u") });
  const image = opened.getByRole("img");
  await image.waitFor();
  await image.evaluate(async (element) => { await element.decode(); });
  const width = await image.evaluate((element) => element.naturalWidth);
  expect(width === 1024, `許可された画像が表示されるはず: 幅 ${width}`);
  await opened.scrollIntoViewIfNeeded();
  await step("ops › 許可されたぬりえを開くと、入力内容と画像が見える", { screen: "ops" });
  await support.getByRole("button", { name: `${GARDEN}：園の共有 ${shareId} を開く`, exact: true }).click();
  const shared = support.getByRole("region", { name: new RegExp(`^${GARDEN}：園の共有（メール`, "u") });
  await shared.getByRole("term").first().waitFor();
  await shared.scrollIntoViewIfNeeded();
  await step("ops › 許可された園の共有を開くと、共有した文が見える", { screen: "ops" });
  await support.getByRole("button", { name: `${GARDEN}：園の設定 ${owner.garden.organizationId} を開く`, exact: true }).click();
  const settings = support.getByRole("region", { name: `${GARDEN}：園の設定`, exact: true });
  await settings.getByText("会話の保持期間").waitFor();
  await settings.scrollIntoViewIfNeeded();
  await step("ops › 許可された園の設定を開くと、保持期間・利用額・APIキーの状態・人数が見える", { screen: "ops" });
  const grantId = await page.evaluate(async ({ path, resourceId }) => {
    const { grants } = await (await fetch(path, { credentials: "same-origin", cache: "no-store" })).json();
    return grants.find((grant) => grant.resource_ids.includes(resourceId))?.id;
  }, { path: GRANTS_PATH, resourceId: runId });
  expect(grantId !== undefined, "運営の一覧に、AI結果の許可があるはず");
  expect(await statusOf(`${GRANTS_PATH}/${grantId}/resources/${owner.garden.organizationId}`) === 404, "許可の範囲にない ID は開けないはず");
  await page.getByRole("button", { name: "最新の情報を取得", exact: true }).click();
  await page.getByRole("region", { name: "監査ログ" }).getByRole("row")
    .filter({ hasText: "ops.support_access_grant.view" }).filter({ hasText: runId }).filter({ hasText: grantId }).first().waitFor();
  await page.getByRole("region", { name: "監査ログ" }).scrollIntoViewIfNeeded();
  await step("ops › 範囲外の ID は404で、開いた記録が許可の ID つきで監査ログに残る", { screen: "ops" });

  await switchTo(owner);
  await page.goto(`/runs/${runId}?organizationId=${owner.garden.organizationId}`);
  await consult.getByRole("button", { name: /までの許可を取り消す$/u }).click();
  await consult.getByRole("status").filter({ hasText: "これから新しく開くことはできません" }).waitFor();
  await consult.scrollIntoViewIfNeeded();
  await step("run › 許可を取り消すと、担当者がこれから開けないことを伝える", { screen: "run" });

  await switchTo(operator);
  expect(await statusOf(`${GRANTS_PATH}/${grantId}/resources/${runId}`) === 404, "取り消した許可では本文を開けないはず");
  expect(await statusOf(`${GRANTS_PATH}/${grantId}/resources/${runId}/image`) === 404, "取り消した許可では画像も開けないはず");
  await page.goto("/ops");
  const openSettings = support.getByRole("button", { name: `${GARDEN}：園の設定 ${owner.garden.organizationId} を開く`, exact: true });
  await openSettings.waitFor();
  expect(await openRun.count() === 0, "取り消した許可は一覧から消えるはず");
  await expireSupportGrants(operator);
  await openSettings.click();
  await support.getByRole("alert").filter({ hasText: "許可の期限が切れたか" }).waitFor();
  await support.getByText("いま見られるものはありません。").waitFor();
  await support.scrollIntoViewIfNeeded();
  await step("ops › 取り消した許可は一覧から消え、期限が切れた許可は開こうとした時点で断られて一覧から消える", { screen: "ops" });
}
