import { COMPOSE_FILLS } from "./support/compose-inputs.mjs";
import { settleMotion } from "./support/motion.mjs";

export const feature = "ai-compose";
export const screens = ["nurie", "illust", "youroku", "seisaku", "runs", "run"];

const SELECTED = "検証すみれ園";
const GENERATED = "検証れんげ園";

const LINKED_APPS = [
  { screen: "nurie", generate: "ぬりえを生成" },
  { screen: "illust", generate: "イラストを生成" },
];
const NAVIGATED_APPS = [
  { screen: "youroku", generate: "指導要録を生成" },
  { screen: "seisaku", generate: "製作レシピを生成" },
];

export default async function aiHistoryOtherGarden({ page, run, step, login, signedInHome, seed, joinGarden, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const user = await seed({ verified: true, garden: SELECTED, role: "owner" });
  const generated = await joinGarden(user, { garden: GENERATED, role: "member" });
  const selectedId = user.garden.organizationId;
  const generatedId = generated.organizationId;
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  const button = (name) => page.getByRole("button", { name, exact: true });
  const gardenSelect = page.getByRole("combobox", { name: "利用する園を選択" });
  const entries = page.getByRole("list", { name: "AI実行履歴" }).getByRole("link");
  const noEntries = page.getByRole("heading", { name: "表示中のAI結果はありません", exact: true });
  const navigation = page.getByRole("navigation", { name: /メインナビゲーション|モバイルナビゲーション/u }).filter({ visible: true }).first();
  const shownGarden = (organizationId) => page.waitForFunction((id) => [...document.querySelectorAll("select")].some((select) => select.value === id), organizationId);

  const selectOnHome = async (organizationId) => {
    await page.goto("/");
    await gardenSelect.waitFor();
    await gardenSelect.selectOption(organizationId);
    await shownGarden(organizationId);
  };
  const confirm = async (screen) => {
    await COMPOSE_FILLS[screen](page);
    await button("確認へ進む").click();
    await button("確認して続ける").click();
  };
  const generateInOtherGarden = async ({ screen, generate }) => {
    await selectOnHome(generatedId);
    await page.goto(`/ai/${screen}`);
    await button("確認へ進む").waitFor();
    await confirm(screen);
    await button(generate).click();
    await page.waitForURL((url) => url.searchParams.has("runId"), { timeout: 60_000 });
    const { pathname, search, searchParams } = new URL(page.url());
    return { bookmark: `${pathname}${search}`, runId: searchParams.get("runId") };
  };
  const openBookmark = async ({ screen }, bookmark) => {
    await selectOnHome(selectedId);
    await page.goto(bookmark);
    await gardenSelect.waitFor();
    expect(await gardenSelect.inputValue() === generatedId, `${screen}: 実行の園に切り替わって開くはず`);
  };
  const assertHistoryOfGeneratedGarden = async (label, runId) => {
    await page.waitForURL((url) => url.pathname === "/runs");
    await entries.first().or(noEntries).waitFor();
    await settleMotion(page);
    expect(await gardenSelect.inputValue() === generatedId, `${label}: 生成した園の履歴を開くはず`);
    expect(await entries.evaluateAll((links, id) => links.some((link) => link.getAttribute("href").includes(id)), runId), `${label}: 生成した実行が履歴にあるはず`);
  };
  const leaveTo = async (link) => {
    await link.click();
    const discard = page.getByRole("dialog", { name: "入力内容を破棄しますか？" }).getByRole("button", { name: "破棄して移動", exact: true });
    await discard.or(page.getByRole("heading", { name: "AI結果", exact: true, level: 1 })).first().waitFor();
    if (await discard.count() > 0) await discard.click();
  };

  for (const app of LINKED_APPS) {
    const { bookmark, runId } = await generateInOtherGarden(app);
    await openBookmark(app, bookmark);
    await page.goto(bookmark.replace(runId, "run-does-not-exist"));
    const history = page.getByRole("link", { name: "AI結果の履歴を開く", exact: true });
    await history.waitFor();
    await step(`${app.screen} › 選んでいる園と違う園の実行の URL を開く → 実行の園に切り替わり、「AI結果の履歴を開く」が出る`, { screen: app.screen });
    await leaveTo(history);
    await assertHistoryOfGeneratedGarden(app.screen, runId);
    await step(`${app.screen} › 「AI結果の履歴を開く」→ 生成した園の履歴に、今回の生成がある`, { screen: "runs" });
  }

  for (const app of NAVIGATED_APPS) {
    const { bookmark, runId } = await generateInOtherGarden(app);
    await openBookmark(app, bookmark);
    await leaveTo(navigation.getByRole("link", { name: "AI結果", exact: true }));
    await assertHistoryOfGeneratedGarden(app.screen, runId);
    await step(`${app.screen} › ナビの「AI結果」→ 生成した園の履歴に、今回の生成がある`, { screen: "runs" });
  }

  await entries.first().click();
  await page.waitForURL((url) => url.pathname.startsWith("/runs/"));
  await page.getByRole("link", { name: "← AI結果の一覧へ戻る", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/runs");
  await entries.first().or(noEntries).waitFor();
  expect(await gardenSelect.inputValue() === generatedId, "詳細から戻っても、生成した園の履歴のはず");
  await step("run › 「← AI結果の一覧へ戻る」→ 生成した園の履歴のまま", { screen: "runs" });

  await gardenSelect.selectOption(selectedId);
  await noEntries.waitFor();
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
