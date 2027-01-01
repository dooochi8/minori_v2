import { COMPOSE_FILLS } from "./compose-inputs.mjs";

const BEFORE_COPY = "コピーする前の文字";
const INTERNALS = /[{}]|共有ID|local-result:|"\w+":/u;

export async function copiedAfter({ page, expect }, press) {
  await page.evaluate((text) => navigator.clipboard.writeText(text), BEFORE_COPY);
  await press();
  const text = await page.evaluate(() => navigator.clipboard.readText());
  expect(text !== BEFORE_COPY, "コピーの操作がクリップボードに何も書いていない");
  return text;
}

export async function withTextApp({ page, context, run, step, login, signedInHome, seed, expect }, { id, name, heading, labels, generateButton, regenerateButton, shareButton = "園内に共有", findField = (editor, label) => editor.getByRole("textbox", { name: label, exact: true }) }, work) {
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
  const draftField = (label) => findField(editor, label);
  const currentRunId = () => new URL(page.url()).searchParams.get("runId");

  const waitDraft = async (revision) => {
    await editor.getByText(new RegExp(`^下書き 改訂 ${revision}・`, "u")).waitFor({ timeout: 60_000 });
    await editor.getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 30_000 });
    expect(await editor.getByRole("alert").count() === 0, `下書きエディタにエラーが出ている: ${await editor.textContent()}`);
  };

  const confirmAndGenerate = async (button, path) => {
    await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
    await page.getByRole("heading", { name: "個人情報の確認", exact: true }).waitFor();
    await step(`${id} › ボタン「確認へ進む」→ 個人情報の確認`, { screen: id });
    await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
    await page.locator(`#${id}-confirmed-title`).waitFor();
    const before = currentRunId();
    const acceptance = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(path) && response.request().method() === "POST");
    await page.getByRole("button", { name: button, exact: true }).click();
    const accepted = await acceptance;
    expect(accepted.status() === 202, `生成の受付は202のはず: ${accepted.status()}`);
    await page.waitForURL((url) => url.searchParams.has("runId") && url.searchParams.get("runId") !== before, { timeout: 30_000 });
    await waitDraft(1);
    const body = accepted.request().postDataJSON();
    return body.input ?? body.input_override;
  };

  await page.goto("/");
  await page.locator(`.ai-app-card--${id} a[href="/ai/${id}"]`).click();
  await page.getByRole("heading", { level: 1, name: heading, exact: true }).waitFor();
  expect(await page.title() === `${name} | minori`, `タイトルが違う: ${await page.title()}`);
  await page.getByText("AIの出力は下書きです", { exact: true }).waitFor();
  await step(`home › カード「${name}」→ 作成画面が開く`, { screen: id });

  await work({
    user,
    editor,
    draftField,
    currentRunId,
    waitDraft,

    async stopsWhenBlank(message) {
      await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
      await page.getByText(message, { exact: true }).waitFor();
      await step(`${id} › 空のまま「確認へ進む」→「${message}」と伝えて止まる`, { screen: id });
    },

    fill: () => COMPOSE_FILLS[id](page),
    generate: () => confirmAndGenerate(generateButton, "/ai-runs"),
    regenerate: () => confirmAndGenerate(regenerateButton, "/regenerations"),

    async edit(label, value, revision) {
      await draftField(label).fill(value);
      await waitDraft(revision);
      await step(`${id} › 「${label}」を直して自動保存`, { screen: id });
    },

    async saveVersion() {
      await editor.getByRole("button", { name: "版を保存", exact: true }).click();
      await editor.getByText(/・保存した版 1\/20$/u).waitFor({ timeout: 30_000 });
      await step(`${id} › ボタン「版を保存」→ 保存した版 1/20`, { screen: id });
    },

    async copyWith(button) {
      const copy = editor.getByRole("button", { name: button, exact: true });
      return copiedAfter({ page, expect }, async () => {
        await copy.click();
        await copy.locator(".jelly-done-mark[data-done]").waitFor();
      });
    },

    async share({ includes, terms = labels }) {
      const share = page.waitForResponse((response) => /\/artifacts\/[^/]+\/shares$/u.test(new URL(response.url()).pathname) && response.request().method() === "POST");
      await editor.getByRole("button", { name: shareButton, exact: true }).click();
      expect((await share).ok(), "共有の応答は成功のはず");
      const shared = editor.getByRole("region", { name: "共有snapshot" });
      await shared.waitFor();
      const sharedTerms = (await shared.getByRole("term").allTextContents()).join("/");
      expect(sharedTerms === terms.join("/"), `共有の確認欄は${name}の項目名で表示するはず: ${sharedTerms}`);
      const sharedText = await shared.textContent();
      expect(sharedText.includes(includes) && !INTERNALS.test(sharedText), `共有の確認欄にJSONや共有IDを出さないはず: ${sharedText}`);
      await step(`${id} › ボタン「${shareButton}」→ 共有した内容を項目ごとに確認`, { screen: id });
      return shared;
    },

    async copiesFromShare({ button, copied = button, text, leavesOut = null, part = null }) {
      await page.getByRole("link", { name: "園の共有", exact: true }).filter({ visible: true }).first().click();
      await page.getByRole("list", { name: "園の共有一覧" }).getByRole("link").first().click();
      await page.waitForURL((url) => url.pathname.startsWith("/shared/"));
      const pressCopy = (pressed, announced) => copiedAfter({ page, expect }, async () => {
        await page.getByRole("button", { name: pressed, exact: true }).click();
        await page.getByText(`${announced}しました。`, { exact: true }).waitFor();
      });
      if (part !== null) {
        const copiedPart = await pressCopy(part.button, part.button);
        expect(copiedPart === part.text, `共有からの「${part.button}」は、下書きの同じ部分のコピーと同じ文になるはず: ${copiedPart}`);
      }
      const copiedShare = await pressCopy(button, copied);
      expect(copiedShare === text, `共有からの「${button}」は、${leavesOut === null ? "全部の項目が" : `${leavesOut}を入れずに`}下書きのコピーと同じ文になるはず: ${copiedShare}`);
      await step(`shared-artifact › ボタン「${button}」→ ${leavesOut === null ? "全部の項目を" : `${leavesOut}を入れずに`}コピー`, { screen: "shared-artifact" });
    },

    async revokesShare() {
      await page.getByRole("button", { name: "共有を解除", exact: true }).click();
      await page.getByRole("button", { name: "解除する", exact: true }).click();
      await page.getByRole("heading", { name: "共有を解除しました", exact: true }).waitFor();
    },

    async leavesOtherAppBlank() {
      await page.getByRole("link", { name: "ホーム", exact: true }).filter({ visible: true }).first().click();
      await page.locator('.ai-app-card--seisaku a[href="/ai/seisaku"]').click();
      await page.getByRole("heading", { name: "製作の材料を入力", exact: true }).waitFor();
      const otherInputs = await page.getByRole("main").getByRole("textbox").evaluateAll((fields) => fields.map((field) => field.value));
      expect(otherInputs.length > 0 && otherInputs.every((value) => value === ""), `ほかの App の入力欄に${name}の入力が混ざらないはず: ${JSON.stringify(otherInputs)}`);
      await step(`home › カード「製作レシピ」→ ${name}の入力も下書きも混ざらず、空で始まる`, { screen: "seisaku" });
    },

    async listsOwnRuns(count) {
      await page.goto("/runs");
      const runs = page.getByRole("list", { name: "AI実行履歴" }).getByRole("link");
      await page.getByRole("radio", { name, exact: true }).check();
      await runs.nth(count - 1).waitFor();
      expect(await runs.count() === count, `${name}の実行は${count}件のはず: ${await runs.count()}`);
      await step(`runs › AI App「${name}」→ 生成と再生成の${count}件`, { screen: "runs" });
      await page.getByRole("radio", { name: "製作レシピ", exact: true }).check();
      await page.getByText("条件に合うAI結果がありません", { exact: true }).waitFor();
      await step(`runs › AI App「製作レシピ」→ ${name}の実行は混ざらず0件`, { screen: "runs" });
    },

    async returnsFromResult({ runId, generated, revision, label, value }) {
      await page.goto(`/runs/${runId}`);
      const result = page.getByRole("region", { name: "結果本文" });
      await result.waitFor({ timeout: 60_000 });
      const resultTerms = (await result.getByRole("term").allTextContents()).join("/");
      expect(resultTerms === labels.join("/"), `結果本文は${name}の項目名で表示するはず: ${resultTerms}`);
      const content = await result.textContent();
      expect(content.includes(generated) && !INTERNALS.test(content), `結果本文にJSONや内部の参照IDを出さないはず: ${content}`);
      await step("run › 結果本文を項目ごとに確認", { screen: "run" });

      await page.getByRole("link", { name: "下書きの編集・共有へ進む", exact: true }).click();
      await editor.getByText(new RegExp(`^下書き 改訂 ${revision}・`, "u")).waitFor({ timeout: 60_000 });
      expect(new URL(page.url()).pathname === `/ai/${id}` && currentRunId() === runId, `結果から同じ実行の下書きへ戻るはず: ${page.url()}`);
      expect(await draftField(label).inputValue() === value, `最初の実行の下書きに直した「${label}」が残るはず: ${await draftField(label).inputValue()}`);
      await step("run › リンク「下書きの編集・共有へ進む」→ 直した下書きに戻る", { screen: id });
    },
  });
  expect(outside.length === 0, `結果を外へ送らないはず: ${outside.join("、")}`);
}
