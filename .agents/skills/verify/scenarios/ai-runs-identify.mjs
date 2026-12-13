export const feature = "ai-results";
export const screens = ["seisaku", "runs", "run"];

const GARDEN = "検証つばき園";
const FIRST = { materials: "落ち葉、画用紙、のり", age: "3〜4歳", season: "秋" };
const SECOND = { materials: "紙コップ、毛糸", age: "5歳", season: "冬" };
const summaryOf = (input) => `${input.materials} / ${input.age} / ${input.season}`;

async function generateSeisaku(page, input) {
  await page.goto("/ai/seisaku");
  await page.getByRole("heading", { name: "製作の材料を入力", exact: true }).waitFor();
  await page.getByRole("textbox", { name: /^素材/u }).fill(input.materials);
  await page.getByRole("textbox", { name: /^対象年齢/u }).fill(input.age);
  await page.getByRole("textbox", { name: /^季節/u }).fill(input.season);
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("button", { name: "製作レシピを生成", exact: true }).click();
  await page.waitForURL((url) => url.searchParams.has("runId"), { timeout: 30_000 });
  await page.getByRole("region", { name: "下書きの編集と保存" }).getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 60_000 });
  return new URL(page.url()).searchParams.get("runId");
}

async function ownApi(page, path) {
  return page.evaluate(async (target) => {
    const response = await fetch(target, { credentials: "same-origin" });
    return { status: response.status, text: await response.text() };
  }, path);
}

export default async function aiRunsIdentify({ page, context, run, step, login, seed, addMember, expect }) {
  expect(run.aiAvailable === true, "`launch --synthetic` か `launch --ai-env` で起動した run が必要");
  const author = await seed({ name: "検証 実行者", verified: true, garden: GARDEN, role: "owner" });
  const colleague = await seed({ name: "検証 同僚", verified: true });
  await addMember(colleague, author.garden, "member");
  const organizationId = author.garden.organizationId;

  expect(await login(author) === 200, "実行者のログインに失敗した");
  await page.getByText("ログイン中", { exact: true }).waitFor();
  const firstRunId = await generateSeisaku(page, FIRST);
  const secondRunId = await generateSeisaku(page, SECOND);
  expect(firstRunId !== secondRunId, "2回の生成は別の run になるはず");

  await page.goto("/runs");
  const history = page.getByRole("list", { name: "AI実行履歴" });
  const firstRow = history.getByRole("link", { name: new RegExp(`製作レシピ ${summaryOf(FIRST)}`, "u") });
  const secondRow = history.getByRole("link", { name: new RegExp(`製作レシピ ${summaryOf(SECOND)}`, "u") });
  await firstRow.waitFor();
  expect(await history.getByRole("link").count() === 2, `一覧は2件のはず: ${await history.getByRole("link").count()}`);
  expect(await firstRow.count() === 1 && await secondRow.count() === 1, "同じ製作レシピの2件を、入力の見出しで1件ずつ選べるはず");
  await step("runs › 同じ製作レシピの2件が、素材・対象年齢・季節の見出しで見分けられる", { screen: "runs" });

  await firstRow.click();
  await page.waitForURL((url) => url.pathname === `/runs/${firstRunId}`);
  await page.getByRole("heading", { name: "結果本文", exact: true }).waitFor({ timeout: 60_000 });
  const updated = page.getByText("更新日時", { exact: false }).locator("time");
  expect(/^\d{4}年\d{1,2}月\d{1,2}日 \d{2}:\d{2}$/u.test(await updated.textContent()), `更新日時は年月日と時刻のはず: ${await updated.textContent()}`);
  const input = page.getByRole("region", { name: "入力内容" });
  const inputText = (await input.textContent()).replace(/\s+/gu, "");
  expect(inputText.includes(`素材${FIRST.materials}対象年齢${FIRST.age}季節${FIRST.season}`), `入力内容は選んだ行の入力のはず: ${inputText}`);
  expect(!inputText.includes(SECOND.materials), "もう1件の入力は出ないはず");
  const followUp = page.getByRole("link", { name: "下書きの編集・共有へ進む", exact: true });
  await followUp.waitFor();
  await step("run › 見出しで選んだ結果の詳細に、更新日時・入力内容・「下書きの編集・共有へ進む」", { screen: "run", fullPage: true });

  await followUp.click();
  await page.waitForURL((url) => url.pathname === "/ai/seisaku" && url.searchParams.get("runId") === firstRunId && url.searchParams.get("organizationId") === organizationId);
  const editor = page.getByRole("region", { name: "下書きの編集と保存" });
  await editor.getByText(/^下書き revision \d+・/u).waitFor({ timeout: 60_000 });
  for (const name of ["版を保存", "園内に共有", "管理者に共有"]) {
    expect(await editor.getByRole("button", { name, exact: true }).count() === 1, `下書きの編集に「${name}」があるはず`);
  }
  await step("seisaku › リンク「下書きの編集・共有へ進む」→ その結果の下書きと共有のボタン", { screen: "seisaku", fullPage: true });

  await context.clearCookies();
  expect(await login(colleague) === 200, "同僚のログインに失敗した");
  await page.getByText("ログイン中", { exact: true }).waitFor();
  const foreignList = await ownApi(page, `/api/v1/organizations/${encodeURIComponent(organizationId)}/ai-runs?limit=20`);
  expect(foreignList.status === 200 && JSON.parse(foreignList.text).items.length === 0, `同じ園の同僚の一覧に実行者の行は出ないはず: ${foreignList.status} ${foreignList.text}`);
  const foreignDetail = await ownApi(page, `/api/v1/ai-runs/${encodeURIComponent(firstRunId)}?include=detail`);
  expect(foreignDetail.status === 403 || foreignDetail.status === 404, `同僚は実行者の詳細を取得できないはず: ${foreignDetail.status}`);
  expect(!foreignDetail.text.includes(FIRST.materials) && !foreignList.text.includes(FIRST.materials), "同僚への応答に実行者の入力が含まれてはいけない");
  await page.goto("/runs");
  await page.getByText("表示中のAI結果はありません", { exact: true }).waitFor();
  await step("runs › 同じ園の同僚には実行者の結果も入力の見出しも出ない", { screen: "runs" });
}
