export const feature = "ai-compose";
export const screens = ["seisaku"];

const GENERATED_TITLE = "秋の落ち葉の貼り絵";
const MANUAL_TITLE = "落ち葉の貼り絵（生成前に入力）";
const EDITED_TITLE = "落ち葉と木の実の貼り絵";

export default async function aiSeisakuRegenerate({ page, run, step, login, account, options, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await page.getByText("SIGNED IN", { exact: true }).waitFor();

  const editor = page.getByRole("region", { name: "下書きの編集と保存" });
  const titleField = editor.getByRole("textbox", { name: "タイトル", exact: true });
  const currentRunId = () => new URL(page.url()).searchParams.get("runId");
  const waitDraft = async (revision) => {
    await editor.getByText(new RegExp(`^下書き revision ${revision}・`, "u")).waitFor({ timeout: 60_000 });
    await editor.getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 30_000 });
    expect(await editor.getByRole("alert").count() === 0, `下書きエディタにエラーが出ている: ${await editor.textContent()}`);
  };
  const generate = async (name, path) => {
    const before = currentRunId();
    const acceptance = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(path) && response.request().method() === "POST");
    await page.getByRole("button", { name, exact: true }).click();
    const status = (await acceptance).status();
    expect(status === 202, `生成の受付は202のはず: ${status}`);
    await page.waitForURL((url) => url.searchParams.has("runId") && url.searchParams.get("runId") !== before, { timeout: 30_000 });
    await waitDraft(1);
  };

  await page.goto("/ai/seisaku");
  await page.getByRole("heading", { name: "製作の材料を入力", exact: true }).waitFor();
  await page.getByRole("textbox", { name: /^素材/u }).fill("落ち葉、画用紙、のり");
  await page.getByRole("textbox", { name: /^対象年齢/u }).fill("3〜4歳");
  await page.getByRole("textbox", { name: /^季節/u }).fill("秋");
  await page.getByRole("textbox", { name: "タイトル", exact: true }).fill(MANUAL_TITLE);
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("heading", { name: "入力を確認しました", exact: true }).waitFor();
  await step("seisaku に材料と生成前のタイトルを入力して確認", { screen: "seisaku" });

  await generate("製作レシピを生成", "/ai-runs");
  const firstRunId = currentRunId();
  expect(await titleField.inputValue() === MANUAL_TITLE, `生成前の編集を下書きへ引き継ぐはず: ${await titleField.inputValue()}`);
  const original = await page.getByRole("region", { name: "生成結果" }).textContent();
  expect(original.includes(GENERATED_TITLE), `AIの原文に合成Providerのタイトルが出るはず: ${original}`);
  await step("seisaku › ボタン「製作レシピを生成」→ 生成前の編集を引き継いだ下書き", { screen: "seisaku" });

  await titleField.fill(EDITED_TITLE);
  await waitDraft(2);
  await step("seisaku › 下書きのタイトルを編集して自動保存", { screen: "seisaku" });

  await generate("製作レシピを再生成", "/regenerations");
  expect(currentRunId() !== firstRunId, "再生成で別の run になるはず");
  expect(await titleField.inputValue() === EDITED_TITLE, `再生成の下書きは編集したタイトルを引き継ぐはず: ${await titleField.inputValue()}`);
  await step("seisaku › ボタン「製作レシピを再生成」→ 編集を引き継いだ新しい下書き", { screen: "seisaku" });
}
