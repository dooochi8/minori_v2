import { COMPOSE_FILLS } from "./support/compose-inputs.mjs";

export const feature = "ai-compose";
export const screens = ["home", "kotoba", "runs", "run", "seisaku"];

const LABELS = ["短く伝える言い方", "気持ちを受け止めて選んでもらう言い方", "楽しく誘う言い方", "声をかけるときのポイント"];
const [SHORT_PHRASE] = LABELS;
const GENERATED = "靴をはこうね。";
const EDITED = "靴をはいて、お外へ行こうね。";
const INTERNALS = /[{}]|共有ID|local-result:|"\w+":/u;

export default async function aiKotobaGenerate({ page, context, run, step, login, signedInHome, seed, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const user = await seed({ verified: true, garden: "検証たんぽぽ園", role: "owner" });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  const appOrigin = new URL(page.url()).origin;
  const outside = [];
  page.on("request", (request) => {
    const { origin, protocol } = new URL(request.url());
    if (/^https?:$/u.test(protocol) && origin !== appOrigin) outside.push(request.url());
  });

  const editor = page.getByRole("region", { name: "下書きの編集と保存" });
  const draftField = (label) => editor.getByRole("textbox", { name: label, exact: true });
  const currentRunId = () => new URL(page.url()).searchParams.get("runId");
  const waitDraft = async (revision) => {
    await editor.getByText(new RegExp(`^下書き 改訂 ${revision}・`, "u")).waitFor({ timeout: 60_000 });
    await editor.getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 30_000 });
    expect(await editor.getByRole("alert").count() === 0, `下書きエディタにエラーが出ている: ${await editor.textContent()}`);
  };
  const confirmInput = async () => {
    await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
    await page.getByRole("heading", { name: "個人情報の確認", exact: true }).waitFor();
    await step("kotoba › ボタン「確認へ進む」→ 個人情報の確認", { screen: "kotoba" });
    await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
    await page.locator("#kotoba-confirmed-title").waitFor();
  };
  const generate = async (name, path) => {
    const before = currentRunId();
    const acceptance = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(path) && response.request().method() === "POST");
    await page.getByRole("button", { name, exact: true }).click();
    const accepted = await acceptance;
    expect(accepted.status() === 202, `生成の受付は202のはず: ${accepted.status()}`);
    await page.waitForURL((url) => url.searchParams.has("runId") && url.searchParams.get("runId") !== before, { timeout: 30_000 });
    await waitDraft(1);
    const body = accepted.request().postDataJSON();
    return body.input ?? body.input_override;
  };

  await page.goto("/");
  await page.locator('.ai-app-card--kotoba a[href="/ai/kotoba"]').click();
  await page.getByRole("heading", { level: 1, name: "言葉をモンテ流に変える", exact: true }).waitFor();
  expect(await page.title() === "モンテ流言葉変換 | minori", `タイトルが違う: ${await page.title()}`);
  await page.getByText("AIの出力は下書きです", { exact: true }).waitFor();
  await step("home › カード「モンテ流言葉変換」→ 作成画面が開く", { screen: "kotoba" });

  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByText("言いたくなった言葉や困っている状況を入力してください。", { exact: true }).waitFor();
  await step("kotoba › 空のまま「確認へ進む」→ 足りない欄を伝えて止まる", { screen: "kotoba" });

  await COMPOSE_FILLS.kotoba(page);
  await confirmInput();
  const firstInput = await generate("言い方を生成", "/ai-runs");
  expect(JSON.stringify(firstInput) === JSON.stringify({ situation: "早く靴をはいて！", age: "3歳" }), `送る入力は言葉と年齢だけのはず: ${JSON.stringify(firstInput)}`);
  const firstRunId = currentRunId();
  expect(await draftField(SHORT_PHRASE).inputValue() === GENERATED, `下書きに合成の言い方が出るはず: ${await draftField(SHORT_PHRASE).inputValue()}`);
  for (const label of LABELS) expect((await draftField(label).inputValue()).length > 0, `「${label}」が空`);
  await step("kotoba › ボタン「言い方を生成」→ 3つの言い方とポイントの下書き", { screen: "kotoba" });

  await draftField(SHORT_PHRASE).fill(EDITED);
  await waitDraft(2);
  await step("kotoba › 「短く伝える言い方」を直して自動保存", { screen: "kotoba" });

  const inputAge = page.getByRole("textbox", { name: /^年齢/u });
  await inputAge.fill("");
  await confirmInput();
  const secondInput = await generate("言い方を再生成", "/regenerations");
  expect(JSON.stringify(secondInput) === JSON.stringify({ situation: "早く靴をはいて！" }), `年齢を消したら年齢を送らないはず: ${JSON.stringify(secondInput)}`);
  expect(currentRunId() !== firstRunId, "再生成で別の run になるはず");
  expect(await draftField(SHORT_PHRASE).inputValue() === EDITED, `再生成しても直した言い方が残るはず: ${await draftField(SHORT_PHRASE).inputValue()}`);
  await step("kotoba › 年齢を消して「言い方を再生成」→ 直した言い方が残る", { screen: "kotoba" });

  await editor.getByRole("button", { name: "版を保存", exact: true }).click();
  await editor.getByText(/・保存した版 1\/20$/u).waitFor({ timeout: 30_000 });
  await step("kotoba › ボタン「版を保存」→ 保存した版 1/20", { screen: "kotoba" });

  await editor.getByRole("button", { name: `${SHORT_PHRASE}をコピー`, exact: true }).click();
  await editor.getByRole("button", { name: `${SHORT_PHRASE}をコピー`, exact: true }).locator(".jelly-done-mark[data-done]").waitFor();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied === EDITED, `直した言い方だけがコピーされるはず: ${copied}`);
  await step("kotoba › ボタン「短く伝える言い方をコピー」→ その項目だけをコピー", { screen: "kotoba" });

  const share = page.waitForResponse((response) => /\/artifacts\/[^/]+\/shares$/u.test(new URL(response.url()).pathname) && response.request().method() === "POST");
  await editor.getByRole("button", { name: "園内に共有", exact: true }).click();
  expect((await share).ok(), "共有の応答は成功のはず");
  const shared = editor.getByRole("region", { name: "共有snapshot" });
  await shared.waitFor();
  const sharedTerms = (await shared.getByRole("term").allTextContents()).join("/");
  expect(sharedTerms === LABELS.join("/"), `共有の確認欄は言葉変換の項目名で表示するはず: ${sharedTerms}`);
  const sharedText = await shared.textContent();
  expect(sharedText.includes(EDITED) && !INTERNALS.test(sharedText), `共有の確認欄にJSONや共有IDを出さないはず: ${sharedText}`);
  await step("kotoba › ボタン「園内に共有」→ 共有した内容を項目ごとに確認", { screen: "kotoba" });
  await editor.getByRole("button", { name: "共有を解除", exact: true }).click();
  await shared.waitFor({ state: "detached" });

  await page.getByRole("link", { name: "← ホームへ戻る", exact: true }).click();
  await page.locator('.ai-app-card--seisaku a[href="/ai/seisaku"]').click();
  await page.getByRole("heading", { name: "製作の材料を入力", exact: true }).waitFor();
  const otherInputs = await page.getByRole("main").getByRole("textbox").evaluateAll((fields) => fields.map((field) => field.value));
  expect(otherInputs.length > 0 && otherInputs.every((value) => value === ""), `ほかの App の入力欄に言葉変換の入力が混ざらないはず: ${JSON.stringify(otherInputs)}`);
  await step("home › カード「製作レシピ」→ 言葉変換の入力も下書きも混ざらず、空で始まる", { screen: "seisaku" });

  await page.goto("/runs");
  const history = page.getByRole("list", { name: "AI実行履歴" });
  await page.getByRole("radio", { name: "モンテ流言葉変換", exact: true }).check();
  await history.getByRole("link").nth(1).waitFor();
  expect(await history.getByRole("link").count() === 2, `言葉変換の実行は2件のはず: ${await history.getByRole("link").count()}`);
  await step("runs › AI App「モンテ流言葉変換」→ 生成と再生成の2件", { screen: "runs" });
  await page.getByRole("radio", { name: "製作レシピ", exact: true }).check();
  await page.getByText("条件に合うAI結果がありません", { exact: true }).waitFor();
  await step("runs › AI App「製作レシピ」→ 言葉変換の実行は混ざらず0件", { screen: "runs" });

  await page.goto(`/runs/${firstRunId}`);
  const result = page.getByRole("region", { name: "結果本文" });
  await result.waitFor({ timeout: 60_000 });
  const resultTerms = (await result.getByRole("term").allTextContents()).join("/");
  expect(resultTerms === LABELS.join("/"), `結果本文は言葉変換の項目名で表示するはず: ${resultTerms}`);
  const content = await result.textContent();
  expect(content.includes(GENERATED) && !INTERNALS.test(content), `結果本文にJSONや内部の参照IDを出さないはず: ${content}`);
  await step("run › 結果本文を項目ごとに確認", { screen: "run" });

  await page.getByRole("link", { name: "下書きの編集・共有へ進む", exact: true }).click();
  await editor.getByText(/^下書き 改訂 2・/u).waitFor({ timeout: 60_000 });
  expect(new URL(page.url()).pathname === "/ai/kotoba" && currentRunId() === firstRunId, `結果から同じ実行の下書きへ戻るはず: ${page.url()}`);
  expect(await draftField(SHORT_PHRASE).inputValue() === EDITED, `最初の実行の下書きに直した言い方が残るはず: ${await draftField(SHORT_PHRASE).inputValue()}`);
  await step("run › リンク「下書きの編集・共有へ進む」→ 直した下書きに戻る", { screen: "kotoba" });
  expect(outside.length === 0, `結果を外へ送らないはず: ${outside.join("、")}`);
}
