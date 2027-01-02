import { COMPOSE_FILLS } from "./support/compose-inputs.mjs";

export const feature = "ai-compose";
export const screens = ["nurie", "runs", "run"];

const SELECTED = "検証すみれ園";
const GENERATED = "検証れんげ園";

export default async function aiHistoryOtherGarden({ page, run, step, login, signedInHome, seed, joinGarden, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const user = await seed({ verified: true, garden: SELECTED, role: "owner" });
  const { organizationId: generatedId } = await joinGarden(user, { garden: GENERATED, role: "member" });
  const selectedId = user.garden.organizationId;
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  const button = (name) => page.getByRole("button", { name, exact: true });
  const link = (name) => page.getByRole("link", { name, exact: true });
  const gardenSelect = page.getByRole("combobox", { name: "利用する園を選択" });
  const entries = page.getByRole("list", { name: "AI実行履歴" }).getByRole("link");
  const noEntries = page.getByRole("heading", { name: "表示中のAI結果はありません", exact: true });
  const navigation = page.getByRole("navigation", { name: /メインナビゲーション|モバイルナビゲーション/u }).filter({ visible: true }).first();

  await gardenSelect.selectOption(generatedId);
  await page.goto("/ai/nurie");
  await COMPOSE_FILLS.nurie(page);
  await button("確認へ進む").click();
  await button("確認して続ける").click();
  await button("ぬりえを生成").click();
  await page.waitForURL((url) => url.searchParams.has("runId"), { timeout: 60_000 });
  const runId = new URL(page.url()).searchParams.get("runId");

  const assertHistoryOfGeneratedGarden = async (label) => {
    await page.waitForURL((url) => url.pathname === "/runs");
    await entries.first().or(noEntries).waitFor();
    expect(await gardenSelect.inputValue() === generatedId, `${label}: 生成した園の履歴を開くはず`);
    expect(await entries.evaluateAll((links, id) => links.some((entry) => entry.getAttribute("href").includes(id)), runId), `${label}: 生成した実行が履歴にあるはず`);
  };

  await page.goto("/runs");
  await entries.first().waitFor();
  await gardenSelect.selectOption(selectedId);
  await page.reload();
  await noEntries.waitFor();
  expect(await gardenSelect.inputValue() === selectedId, "生成した園と違う園を選んだ状態から始めるはず");
  await page.goto(`/ai/nurie?runId=run-does-not-exist&organizationId=${generatedId}`);
  await link("AI結果の履歴を開く").waitFor();
  expect(await gardenSelect.inputValue() === generatedId, "実行の園に切り替わって開くはず");
  await step("nurie › 選んでいる園と違う園の、見つからない実行の URL を開く → 実行の園に切り替わり、「AI結果の履歴を開く」が出る", { screen: "nurie" });
  await link("AI結果の履歴を開く").click();
  await assertHistoryOfGeneratedGarden("結果の欄のリンク");
  await step("nurie › 「AI結果の履歴を開く」→ 生成した園の履歴に、今回の生成がある", { screen: "runs" });

  for (const [name, back] of [
    ["「← AI結果の一覧へ戻る」", link("← AI結果の一覧へ戻る")],
    ["ナビ「AI結果」", navigation.getByRole("link", { name: "AI結果", exact: true })],
  ]) {
    await entries.first().click();
    await page.getByRole("region", { name: "対象の園" }).waitFor();
    await back.click();
    await assertHistoryOfGeneratedGarden(`詳細の${name}`);
  }
  await step("run › 「← AI結果の一覧へ戻る」とナビ「AI結果」→ どちらも生成した園の履歴のまま", { screen: "runs" });

  await gardenSelect.selectOption(selectedId);
  await page.waitForURL((url) => url.pathname === "/runs" && !url.searchParams.has("organizationId"));
  await page.reload();
  await noEntries.waitFor();
  expect(await gardenSelect.inputValue() === selectedId, "選び直した園は、読み直しても選ばれているはず");
  await step("runs › 「利用する園を選択」で別の園 → その園の履歴に変わり、読み直しても残る", { screen: "runs" });

  await page.goto("/runs?organizationId=garden-i-left");
  await page.getByRole("heading", { name: "開こうとした園のAI結果は表示できません", exact: true }).waitFor();
  await noEntries.waitFor();
  expect(await gardenSelect.inputValue() === selectedId, "所属していない園を開こうとしたら、選んでいる園の履歴のはず");
  await step("runs › 所属していない園の履歴の URL → 別の園の履歴だと伝える", { screen: "runs" });
}
