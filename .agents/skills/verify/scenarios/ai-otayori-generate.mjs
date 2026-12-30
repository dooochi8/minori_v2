import { isDeepStrictEqual } from "node:util";

import { COMPOSE_FILLS } from "./support/compose-inputs.mjs";

export const feature = "ai-compose";
export const screens = ["home", "otayori", "runs", "run", "seisaku", "shared", "shared-artifact"];

const LABELS = ["題名", "本文", "日時・場所・持ち物のまとめ", "出す前に確かめること"];
const [TITLE, BODY, DETAILS, CHECKS] = LABELS;
const GENERATED = "秋の遠足のお知らせ";
const WRITTEN_TITLE = "秋の遠足に出かけます";
const EDITED = "10月16日に、ひだまり公園へ秋の遠足に出かけます。";
const LETTER_TEXT = `${WRITTEN_TITLE}\n\n${EDITED}`;
const LETTER = { letter_type: "行事・事務の案内", message: "秋の遠足でどんぐり拾いをする。雨の日は次の日に延ばす。", audience: "園全体", season: "10月", date_time: "10月16日 9時集合", place: "ひだまり公園", belongings: "お弁当、水筒" };
const EVENT_INPUTS = ["#otayori-date-time", "#otayori-place", "#otayori-belongings"];
const PAIRS = [["#otayori-date-time", "#otayori-place"], ["#otayori-audience", "#otayori-season"]];
const PAIR_WIDTHS = [1280, 1000, 800];
const INTERNALS = /[{}]|共有ID|local-result:|"\w+":/u;

async function generatedOriginal(page) {
  const original = page.locator("details", { has: page.getByText("AIが生成した原文（4項目）", { exact: true }) });
  const textOf = (label) => original.locator("div", { has: page.getByRole("heading", { name: label, exact: true, includeHidden: true }) }).locator("pre").textContent();
  return new Map(await Promise.all(LABELS.map(async (label) => [label, await textOf(label)])));
}

async function misalignedPairs(page) {
  const original = page.viewportSize();
  const problems = [];
  for (const width of PAIR_WIDTHS) {
    await page.setViewportSize({ width, height: original.height });
    for (const pair of PAIRS) {
      const [left, right] = await Promise.all(pair.map((selector) => page.locator(selector).boundingBox()));
      const sideBySide = right.x >= left.x + left.width;
      if (sideBySide && (Math.abs(left.y - right.y) > 1 || Math.abs(left.height - right.height) > 1)) problems.push(`幅${width} ${pair.join(" と ")}: 上端 ${left.y} と ${right.y}、高さ ${left.height} と ${right.height}`);
    }
  }
  await page.setViewportSize(original);
  return problems;
}

export default async function aiOtayoriGenerate({ page, context, run, step, login, signedInHome, seed, expect }) {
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
    await step("otayori › ボタン「確認へ進む」→ 個人情報の確認", { screen: "otayori" });
    await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
    await page.locator("#otayori-confirmed-title").waitFor();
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
  await page.locator('.ai-app-card--otayori a[href="/ai/otayori"]').click();
  await page.getByRole("heading", { level: 1, name: "お便りをつくる", exact: true }).waitFor();
  expect(await page.title() === "お便り | minori", `タイトルが違う: ${await page.title()}`);
  await page.getByText("AIの出力は下書きです", { exact: true }).waitFor();
  await step("home › カード「お便り」→ 作成画面が開く", { screen: "otayori" });

  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByText("種類を選んでください。", { exact: true }).waitFor();
  await step("otayori › 空のまま「確認へ進む」→ 種類を選ぶように伝えて止まる", { screen: "otayori" });

  const letterType = page.getByRole("combobox", { name: /^種類/u });
  const eventInputs = page.locator(EVENT_INPUTS.join(","));
  await letterType.selectOption("日々の様子");
  expect(await eventInputs.count() === 0, "「日々の様子」では日時・場所・持ち物の欄を出さないはず");
  await step("otayori › 種類「日々の様子」→ 日時・場所・持ち物の欄は出ない", { screen: "otayori" });

  await COMPOSE_FILLS.otayori(page);
  expect(await eventInputs.count() === EVENT_INPUTS.length, "「行事・事務の案内」では日時・場所・持ち物の欄を出すはず");
  await step("otayori › 種類「行事・事務の案内」→ 日時・場所・持ち物の欄に入力する", { screen: "otayori" });
  const misaligned = await misalignedPairs(page);
  expect(misaligned.length === 0, `横に並ぶ欄の上端と高さが揃うはず:\n${misaligned.join("\n")}`);
  const writtenTitle = page.getByRole("textbox", { name: TITLE, exact: true });
  await writtenTitle.fill(WRITTEN_TITLE);
  expect(await writtenTitle.inputValue() === WRITTEN_TITLE, "生成の前に題名を書けるはず");
  await step("otayori › 生成の前に「題名」だけを自分で書く", { screen: "otayori" });
  await confirmInput();
  const firstInput = await generate("お便りを生成", "/ai-runs");
  expect(isDeepStrictEqual(firstInput, LETTER), `送る入力は画面に出ている7つの欄のはず: ${JSON.stringify(firstInput)}`);
  const firstRunId = currentRunId();
  const generated = await generatedOriginal(page);
  expect(generated.get(TITLE) === GENERATED, `AIの原文に合成の題名が出るはず: ${generated.get(TITLE)}`);
  const expectDraft = async (expected) => {
    for (const label of LABELS) expect(await draftField(label).inputValue() === expected[label], `下書きの「${label}」が違う: ${await draftField(label).inputValue()}`);
  };
  const firstDraft = { ...Object.fromEntries(generated), [TITLE]: WRITTEN_TITLE };
  await expectDraft(firstDraft);
  await step("otayori › ボタン「お便りを生成」→ 自分で書いた題名と、AIの本文・まとめ・出す前に確かめることの下書き", { screen: "otayori" });

  await draftField(BODY).fill(EDITED);
  await waitDraft(2);
  await step("otayori › 「本文」を直して自動保存", { screen: "otayori" });

  await letterType.selectOption("日々の様子");
  await confirmInput();
  const secondInput = await generate("お便りを再生成", "/regenerations");
  const { date_time: _dateTime, place: _place, belongings: _belongings, ...shown } = LETTER;
  expect(isDeepStrictEqual(secondInput, { ...shown, letter_type: "日々の様子" }), `隠れた日時・場所・持ち物は送らないはず: ${JSON.stringify(secondInput)}`);
  expect(currentRunId() !== firstRunId, "再生成で別の run になるはず");
  await expectDraft({ ...firstDraft, [BODY]: EDITED });
  await step("otayori › 種類を「日々の様子」に変えて「お便りを再生成」→ 隠れた欄は送らず、直した題名と本文が残る", { screen: "otayori" });

  await draftField(DETAILS).fill("");
  await waitDraft(2);
  const copyDetails = editor.getByRole("button", { name: `${DETAILS}をコピー`, exact: true });
  await copyDetails.click();
  await copyDetails.locator(".jelly-done-mark[data-done]").waitFor();
  expect(await editor.getByRole("alert").count() === 0, `空の「${DETAILS}」をコピーしても編集欄を止めないはず: ${await editor.textContent()}`);
  await step(`otayori › 「${DETAILS}」を空にして「${DETAILS}をコピー」→ エラーにならない`, { screen: "otayori" });

  await editor.getByRole("button", { name: "版を保存", exact: true }).click();
  await editor.getByText(/・保存した版 1\/20$/u).waitFor({ timeout: 30_000 });
  await step("otayori › ボタン「版を保存」→ 保存した版 1/20", { screen: "otayori" });

  const copyLetter = editor.getByRole("button", { name: "コピー", exact: true });
  await copyLetter.click();
  await copyLetter.locator(".jelly-done-mark[data-done]").waitFor();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied === LETTER_TEXT, `保護者へ渡す題名と本文だけがコピーされるはず: ${copied}`);
  expect(!copied.includes(await draftField(CHECKS).inputValue()), `「${CHECKS}」はコピーに入れないはず: ${copied}`);
  await step("otayori › ボタン「コピー」→ 題名と本文だけをコピーし、出す前に確かめることは入れない", { screen: "otayori" });

  const share = page.waitForResponse((response) => /\/artifacts\/[^/]+\/shares$/u.test(new URL(response.url()).pathname) && response.request().method() === "POST");
  await editor.getByRole("button", { name: "園内に共有", exact: true }).click();
  expect((await share).ok(), "共有の応答は成功のはず");
  const shared = editor.getByRole("region", { name: "共有snapshot" });
  await shared.waitFor();
  const sharedTerms = (await shared.getByRole("term").allTextContents()).join("/");
  expect(sharedTerms === [TITLE, BODY, CHECKS].join("/"), `共有の確認欄はお便りの項目名で、空のまとめを除いて表示するはず: ${sharedTerms}`);
  const sharedText = await shared.textContent();
  expect(sharedText.includes(EDITED) && !INTERNALS.test(sharedText), `共有の確認欄にJSONや共有IDを出さないはず: ${sharedText}`);
  await step("otayori › ボタン「園内に共有」→ 共有した内容を項目ごとに確認", { screen: "otayori" });

  await page.getByRole("link", { name: "園の共有", exact: true }).filter({ visible: true }).first().click();
  await page.getByRole("list", { name: "園の共有一覧" }).getByRole("link").first().click();
  await page.waitForURL((url) => url.pathname.startsWith("/shared/"));
  const copyShared = page.getByRole("button", { name: "お便りをコピー", exact: true });
  await copyShared.click();
  await page.getByText("お便りをコピーしました。", { exact: true }).waitFor();
  const copiedShare = await page.evaluate(() => navigator.clipboard.readText());
  expect(copiedShare === LETTER_TEXT, `共有からも、保護者へ渡す題名と本文だけがコピーされるはず: ${copiedShare}`);
  await step("shared-artifact › ボタン「お便りをコピー」→ 出す前に確かめることを入れずにコピー", { screen: "shared-artifact" });
  await page.getByRole("button", { name: "共有を解除", exact: true }).click();
  await page.getByRole("button", { name: "解除する", exact: true }).click();
  await page.getByRole("heading", { name: "共有を解除しました", exact: true }).waitFor();

  await page.getByRole("link", { name: "ホーム", exact: true }).filter({ visible: true }).first().click();
  await page.locator('.ai-app-card--seisaku a[href="/ai/seisaku"]').click();
  await page.getByRole("heading", { name: "製作の材料を入力", exact: true }).waitFor();
  const otherInputs = await page.getByRole("main").getByRole("textbox").evaluateAll((fields) => fields.map((field) => field.value));
  expect(otherInputs.length > 0 && otherInputs.every((value) => value === ""), `ほかの App の入力欄にお便りの入力が混ざらないはず: ${JSON.stringify(otherInputs)}`);
  await step("home › カード「製作レシピ」→ お便りの入力も下書きも混ざらず、空で始まる", { screen: "seisaku" });

  await page.goto("/runs");
  const history = page.getByRole("list", { name: "AI実行履歴" });
  await page.getByRole("radio", { name: "お便り", exact: true }).check();
  await history.getByRole("link").nth(1).waitFor();
  expect(await history.getByRole("link").count() === 2, `お便りの実行は2件のはず: ${await history.getByRole("link").count()}`);
  await step("runs › AI App「お便り」→ 生成と再生成の2件", { screen: "runs" });
  await page.getByRole("radio", { name: "製作レシピ", exact: true }).check();
  await page.getByText("条件に合うAI結果がありません", { exact: true }).waitFor();
  await step("runs › AI App「製作レシピ」→ お便りの実行は混ざらず0件", { screen: "runs" });

  await page.goto(`/runs/${firstRunId}`);
  const result = page.getByRole("region", { name: "結果本文" });
  await result.waitFor({ timeout: 60_000 });
  const resultTerms = (await result.getByRole("term").allTextContents()).join("/");
  expect(resultTerms === LABELS.join("/"), `結果本文はお便りの項目名で表示するはず: ${resultTerms}`);
  const content = await result.textContent();
  expect(content.includes(GENERATED) && !INTERNALS.test(content), `結果本文にJSONや内部の参照IDを出さないはず: ${content}`);
  await step("run › 結果本文を項目ごとに確認", { screen: "run" });

  await page.getByRole("link", { name: "下書きの編集・共有へ進む", exact: true }).click();
  await editor.getByText(/^下書き 改訂 2・/u).waitFor({ timeout: 60_000 });
  expect(new URL(page.url()).pathname === "/ai/otayori" && currentRunId() === firstRunId, `結果から同じ実行の下書きへ戻るはず: ${page.url()}`);
  expect(await draftField(BODY).inputValue() === EDITED, `最初の実行の下書きに直した本文が残るはず: ${await draftField(BODY).inputValue()}`);
  await step("run › リンク「下書きの編集・共有へ進む」→ 直した下書きに戻る", { screen: "otayori" });
  expect(outside.length === 0, `結果を外へ送らないはず: ${outside.join("、")}`);
}
