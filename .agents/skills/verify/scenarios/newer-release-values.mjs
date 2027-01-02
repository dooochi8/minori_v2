import { generateMail, share } from "./support/mail-share.mjs";

export const feature = "ai-results";
export const screens = ["home", "runs", "shared", "settings"];

const FROM_A_NEWER_RELEASE = "added_in_a_newer_release";
const AI_RUNS = "**/api/v1/organizations/*/ai-runs?*";
const SHARES = /\/api\/v1\/organizations\/[^/]+\/shared-artifacts(\?.*)?$/u;
const AI_KEYS = "**/api/v1/organizations/*/ai-keys";
const SKIPPED = (name) => `この画面では表示できない${name}が1件あります。ページを読み込み直すと、表示できることがあります。`;

function rewrite(page, url, change) {
  return page.route(url, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    return route.fulfill({ response, json: change(await response.json()) });
  });
}

function expectNoSideScroll(page) {
  return page.waitForFunction(() => document.documentElement.scrollWidth <= window.innerWidth);
}

const firstRow = (key) => (body) => ({ ...body, items: body.items.map((row, index) => (index === 0 ? { ...row, [key]: FROM_A_NEWER_RELEASE } : row)) });

export default async function newerReleaseValues({ page, run, step, login, signedInHome, seed, expect }) {
  expect(run.aiAvailable === true, "`launch --synthetic` で起動した run が必要");
  const owner = await seed({ verified: true, garden: "検証あさがお園", role: "owner", name: "検証 あさがお" });
  expect(await login(owner) === 200, "ログインに失敗した");
  await signedInHome();
  for (const visibility of ["園内に共有", "管理者に共有"]) await share(page, await generateMail(page, expect), visibility, expect);

  await rewrite(page, AI_RUNS, firstRow("status"));
  await page.goto("/runs");
  const history = page.getByRole("list", { name: "AI実行履歴" });
  await history.getByRole("link").first().waitFor();
  expect(await history.getByRole("link").count() === 1, "知らない状態の1件だけを除き、残りの1件は表示するはず");
  await page.getByText(SKIPPED("結果"), { exact: true }).waitFor();
  await expectNoSideScroll(page);
  await step("runs › 2件のうち1件が画面の知らない状態 → 残りの1件と、表示できない件数を出す", { screen: "runs" });

  await page.goto("/");
  const week = page.getByRole("region", { name: "今週できたAI結果" });
  await week.getByText("件以上", { exact: true }).waitFor();
  await expectNoSideScroll(page);
  await step("home › 表示できない結果があるとき、今週の件数を言い切らない", { screen: "home" });

  await rewrite(page, SHARES, firstRow("visibility"));
  await page.goto("/shared");
  await page.getByText(SKIPPED("共有"), { exact: true }).waitFor();
  expect(await page.locator('a[href^="/shared/"]').count() === 1, "知らない公開範囲の1件だけを除き、残りの1件は表示するはず");
  await expectNoSideScroll(page);
  await step("shared › 2件のうち1件が画面の知らない公開範囲 → 残りの1件と、表示できない件数を出す", { screen: "shared" });

  await rewrite(page, AI_KEYS, (body) => ({ ...body, providers: body.providers.map((key) => (key.provider === "anthropic" ? { ...key, status: FROM_A_NEWER_RELEASE } : key)) }));
  await page.goto("/settings#ai-keys");
  const card = page.getByRole("region", { name: "AIのAPIキー" });
  const row = (name) => card.getByRole("listitem").filter({ has: page.getByRole("heading", { name, exact: true }) });
  await row("Claude").getByText("表示できません", { exact: true }).waitFor();
  expect(await row("Claude").getByRole("button").count() === 0, "状態が分からないキーには操作を出さないはず");
  expect(await row("Gemini").getByText("表示できません", { exact: true }).count() === 0, "知っている状態のキーはそのまま表示するはず");
  await row("Gemini").getByText("未登録", { exact: true }).waitFor();
  await row("Gemini").getByRole("button", { name: "Geminiのキーを登録する", exact: true }).waitFor();
  await expectNoSideScroll(page);
  await step("settings › Claude のキーだけが画面の知らない状態 → Claude は「表示できません」、Gemini はこれまでどおり", { screen: "settings" });
}
