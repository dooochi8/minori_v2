export const feature = "ai-compose";
export const screens = ["youroku", "runs", "run"];

const GENERATED_DRAFT = "年長。積み木で長い道を作り、隣の友達に通してよいと声をかけた。去年は積み木を一人で積んで崩していた。";
const MANUAL_DRAFT = "年長。積み木の道を友達と共有した（生成前に入力）。";
const EDITED_DRAFT = "年長。積み木で長い道を作り、友達に通ってよいと伝えた。";

export default async function aiYourokuRegenerate({ page, run, step, login, signedInHome, account, options, expect }) {
  expect(run.aiAvailable === true, "`launch --synthetic` か `launch --ai-env` で起動した run が必要");
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  const editor = page.getByRole("region", { name: "下書きの編集と保存" });
  const draftField = editor.getByRole("textbox", { name: "文案", exact: true });
  const keepEditing = page.getByRole("checkbox", { name: "現在の3欄を次の生成に引き継ぐ", exact: true });
  const currentRunId = () => new URL(page.url()).searchParams.get("runId");
  const waitDraft = async (revision) => {
    await editor.getByText(new RegExp(`^下書き 改訂 ${revision}・`, "u")).waitFor({ timeout: 60_000 });
    await editor.getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 30_000 });
    expect(await editor.getByRole("alert").count() === 0, `下書きエディタにエラーが出ている: ${await editor.textContent()}`);
  };
  const generate = async (name, path, inherit) => {
    const before = currentRunId();
    if (inherit) await keepEditing.check();
    else await keepEditing.uncheck();
    const acceptance = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(path) && response.request().method() === "POST");
    await page.getByRole("button", { name, exact: true }).click();
    const status = (await acceptance).status();
    expect(status === 202, `生成の受付は202のはず: ${status}`);
    await page.waitForURL((url) => url.searchParams.has("runId") && url.searchParams.get("runId") !== before, { timeout: 30_000 });
    await page.locator(`section[data-run-id="${currentRunId()}"]`).waitFor({ timeout: 60_000 });
    await waitDraft(1);
  };

  await page.goto("/ai/youroku");
  await page.getByRole("heading", { name: "指導要録の材料を入力", exact: true }).waitFor();
  await page.getByRole("combobox", { name: /^学年/u }).selectOption("年長");
  await page.getByRole("textbox", { name: /^今年のエピソード/u }).fill("積み木で長い道を作り、隣の友達に通してよいと声をかけた。");
  await page.getByRole("textbox", { name: /^前年度記録/u }).fill("去年は積み木を一人で積んで崩していた。");
  await page.getByRole("textbox", { name: "文案", exact: true }).fill(MANUAL_DRAFT);
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("button", { name: "指導要録を生成", exact: true }).waitFor();
  await step("youroku に材料と生成前の文案を入力して確認", { screen: "youroku" });

  await generate("指導要録を生成", "/ai-runs", true);
  const firstRunId = currentRunId();
  expect(await draftField.inputValue() === MANUAL_DRAFT, `引き継ぐを選ぶと生成前の文案が下書きに入るはず: ${await draftField.inputValue()}`);
  const source = await page.getByRole("region", { name: "元AI出力" }).textContent();
  expect(source.includes(GENERATED_DRAFT), `元AI出力に合成Providerの文案が出るはず: ${source}`);
  await step("youroku › 引き継いで「指導要録を生成」→ 生成前の文案を引き継いだ下書き", { screen: "youroku" });

  await draftField.fill(EDITED_DRAFT);
  await waitDraft(2);
  await step("youroku › 下書きの文案を編集して自動保存", { screen: "youroku" });

  await generate("指導要録を再生成", "/regenerations", true);
  const inheritedRunId = currentRunId();
  expect(inheritedRunId !== firstRunId, "再生成で別の run になるはず");
  expect(await draftField.inputValue() === EDITED_DRAFT, `引き継いだ再生成の下書きは編集した文案のはず: ${await draftField.inputValue()}`);
  await step("youroku › 引き継いで「指導要録を再生成」→ 編集を引き継いだ新しい下書き", { screen: "youroku" });

  await generate("指導要録を再生成", "/regenerations", false);
  expect(![firstRunId, inheritedRunId].includes(currentRunId()), "引き継がない再生成は3つ目の run になるはず");
  expect(await draftField.inputValue() === GENERATED_DRAFT, `引き継がない再生成の下書きは生成した文案のはず: ${await draftField.inputValue()}`);
  await step("youroku › 引き継がずに「指導要録を再生成」→ 生成した文案の下書き", { screen: "youroku" });

  const share = page.waitForResponse((response) => /\/artifacts\/[^/]+\/shares$/u.test(new URL(response.url()).pathname) && response.request().method() === "POST");
  await editor.getByRole("button", { name: "園内に共有", exact: true }).click();
  const shareResponse = await share;
  expect(shareResponse.ok(), `共有の応答は成功のはず: ${shareResponse.status()}`);
  const shared = editor.getByRole("region", { name: "共有snapshot" });
  await shared.waitFor();
  const sharedTerms = (await shared.getByRole("term").allTextContents()).join("/");
  expect(sharedTerms === "文案/注意点/修正候補", `共有の確認欄は指導要録の項目名で表示するはず: ${sharedTerms}`);
  const sharedText = await shared.textContent();
  expect(sharedText.includes(GENERATED_DRAFT) && !/[{}]|共有ID|"\w+":/u.test(sharedText), `共有の確認欄にJSONや共有IDを出さないはず: ${sharedText}`);
  await step("youroku › ボタン「園内に共有」→ 共有した内容を項目ごとに確認", { screen: "youroku" });
  await editor.getByRole("button", { name: "共有を解除", exact: true }).click();
  await shared.waitFor({ state: "detached" });

  await page.goto("/runs");
  await page.getByRole("list", { name: "AI実行履歴" }).getByRole("link").first().click();
  await page.waitForURL((url) => url.pathname.startsWith("/runs/"));
  const result = page.getByRole("region", { name: "結果本文" });
  await result.waitFor({ timeout: 60_000 });
  const resultTerms = (await result.getByRole("term").allTextContents()).join("/");
  expect(resultTerms === "文案/注意点/修正候補", `結果本文は指導要録の項目名で表示するはず: ${resultTerms}`);
  const content = await result.textContent();
  expect(content.includes(GENERATED_DRAFT) && !/[{}]|local-result:|"\w+":/u.test(content), `結果本文にJSONや内部の参照IDを出さないはず: ${content}`);
  await step("履歴の最新項目 → run の結果本文を項目ごとに確認", { screen: "run" });
}
