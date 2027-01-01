import { copiedAfter } from "./support/text-app.mjs";

export const feature = "ai-compose";
export const screens = ["geki", "run", "shared-artifact"];

const GENERATED_TITLE = "よいしょ、おおきなかぶ";
const EDITED_TITLE = "みんなで ぬこう、おおきなかぶ";
const SECTION_LABELS = "題名/あらすじ/配役一覧/台本/演出・準備のメモ";

export default async function aiGekiGenerate({ page, context, run, step, login, signedInHome, account, options, expect }) {
  expect(run.aiAvailable === true, "`launch --synthetic` か、geki を公開した `launch --ai-env` で起動した run が必要");
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  const draftEditor = page.getByRole("region", { name: "下書きの編集と保存" });
  const editor = draftEditor.getByRole("group", { name: "台本を編集" });
  const titleField = editor.getByRole("textbox", { name: "題名", exact: true });
  const castRegion = editor.getByRole("region", { name: "配役一覧" });
  const currentRunId = () => new URL(page.url()).searchParams.get("runId");
  const waitDraft = async (revision) => {
    await draftEditor.getByText(new RegExp(`^下書き 改訂 ${revision}・`, "u")).waitFor({ timeout: 60_000 });
    await draftEditor.getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 30_000 });
    expect(await draftEditor.getByRole("alert").count() === 0, `下書きエディタにエラーが出ている: ${await draftEditor.textContent()}`);
  };
  const generate = async (name, path) => {
    const before = currentRunId();
    const acceptance = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(path) && response.request().method() === "POST");
    await page.getByRole("button", { name, exact: true }).click();
    const status = (await acceptance).status();
    expect(status === 202, `生成の受付は202のはず: ${status}`);
    await page.waitForURL((url) => url.searchParams.has("runId") && url.searchParams.get("runId") !== before, { timeout: 30_000 });
    await page.getByText("AIの下書きを取得しました。配役と台本を確認して編集してください。", { exact: true }).waitFor({ timeout: 60_000 });
    await waitDraft(1);
  };

  const card = page.locator(".ai-app-card--geki");
  await card.getByRole("link", { name: "入力画面を開く", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/ai/geki");
  await page.getByRole("heading", { name: "劇の条件を入力", exact: true }).waitFor();
  await step("home › 劇脚本メーカーのカード「入力画面を開く」→ geki", { screen: "geki" });

  await page.getByRole("combobox", { name: /^学年/u }).selectOption("年少（3歳児）");
  await page.getByRole("textbox", { name: /^子どもの人数/u }).fill("6");
  await page.getByRole("combobox", { name: /^台本の長さ/u }).selectOption("5分程度");
  await page.getByRole("textbox", { name: /^物語のテーマ/u }).fill("みんなで大きなかぶを抜く");
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("heading", { name: "入力を確認しました", exact: true }).waitFor();
  await step("geki に学年・人数・長さ・テーマを入力して確認", { screen: "geki" });

  await generate("劇脚本を生成", "/ai-runs");
  const firstRunId = currentRunId();
  expect(await titleField.inputValue() === GENERATED_TITLE, `題名に合成Providerの題名が入るはず: ${await titleField.inputValue()}`);
  const castRoles = await castRegion.getByRole("textbox", { name: "役名", exact: true }).evaluateAll((inputs) => inputs.map((input) => input.value));
  expect(castRoles.join("/") === "おじいさん/いぬ/ねずみ", `配役一覧は役名ごとの行で出るはず: ${castRoles.join("/")}`);
  const sceneCount = await editor.getByRole("region", { name: "台本" }).getByRole("heading", { level: 4 }).count();
  expect(sceneCount === 2, `台本は場面ごとに出るはず: ${sceneCount}`);
  expect(await editor.getByRole("status").filter({ hasText: "配役と台本を確認してください。" }).count() === 0, "合成の台本は配役の検査を満たすはず");
  await step("geki › ボタン「劇脚本を生成」→ 題名・配役一覧・場面ごとの台本を下書きとして表示", { screen: "geki" });

  await titleField.fill(EDITED_TITLE);
  await waitDraft(2);
  await step("geki › 題名を編集して自動保存（改訂 2）", { screen: "geki" });

  await editor.getByRole("button", { name: "役を足す", exact: true }).click();
  await castRegion.getByRole("textbox", { name: "役名", exact: true }).last().fill("かぶ");
  const notices = editor.getByRole("status").filter({ hasText: "配役と台本を確認してください。" });
  await notices.waitFor();
  const blocked = await notices.textContent();
  expect(blocked.includes("直すまで保存しません"), `役の説明が空の間は保存しないと知らせるはず: ${blocked}`);
  await draftEditor.getByText("保存できない内容があるため、まだ保存していません。", { exact: true }).waitFor();
  expect(await draftEditor.getByRole("button", { name: "園内に共有", exact: true }).isDisabled(), "保存できない間は共有できないはず");
  expect(await page.getByRole("button", { name: "劇脚本を再生成", exact: true }).isDisabled(), "保存していない編集がある間は再生成で置き換えないはず");
  await step("geki › 「役を足す」で役「かぶ」を足す → 説明が空の間は保存せず、共有と再生成も止める", { screen: "geki" });

  await page.getByRole("navigation").getByRole("link", { name: "ホーム" }).first().click();
  const dialog = page.getByRole("dialog", { name: "入力内容を破棄しますか？" });
  await dialog.waitFor();
  await step("geki › 保存していない編集があるままナビ「ホーム」→ 破棄の確認", { screen: "geki" });
  await dialog.getByRole("button", { name: "編集を続ける", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
  expect(new URL(page.url()).pathname === "/ai/geki" && await castRegion.getByRole("textbox", { name: "役名", exact: true }).last().inputValue() === "かぶ", "編集を続けると画面と編集内容が残るはず");

  await castRegion.getByRole("textbox", { name: "役の説明", exact: true }).last().fill("みんなで抜く大きなかぶ。");
  await waitDraft(3);
  const noticeText = await notices.textContent();
  expect(noticeText.includes("配役の人数の合計（7人）が、子どもの人数（6人）と合っていません。"), `人数の不一致を知らせるはず: ${noticeText}`);
  expect(noticeText.includes("セリフのない役があります。"), `出番のない役を知らせるはず: ${noticeText}`);
  expect(!noticeText.includes("直すまで保存しません"), `説明を入れたら保存できるはず: ${noticeText}`);
  await draftEditor.getByRole("button", { name: "版を保存", exact: true }).click();
  await draftEditor.getByRole("listitem").filter({ hasText: "保存版 1" }).waitFor({ timeout: 30_000 });
  await step("geki › 役の説明を入れて自動保存 → 「版を保存」で保存版 1（人数の注意は残る）", { screen: "geki" });

  const share = page.waitForResponse((response) => /\/artifacts\/[^/]+\/shares$/u.test(new URL(response.url()).pathname) && response.request().method() === "POST");
  await draftEditor.getByRole("button", { name: "園内に共有", exact: true }).click();
  const shareResponse = await share;
  expect(shareResponse.ok(), `共有の応答は成功のはず: ${shareResponse.status()}`);
  const shared = draftEditor.getByRole("region", { name: "共有snapshot" });
  await shared.waitFor();
  const sharedTerms = (await shared.getByRole("term").allTextContents()).join("/");
  expect(sharedTerms === SECTION_LABELS, `共有の確認欄は劇脚本の項目名で表示するはず: ${sharedTerms}`);
  const sharedText = await shared.textContent();
  expect(sharedText.includes(EDITED_TITLE) && sharedText.includes("かぶ（1人）：みんなで抜く大きなかぶ。") && !/[{}]|共有ID|"\w+":/u.test(sharedText), `共有の確認欄に台本を読める文で出し、JSONや共有IDを出さないはず: ${sharedText}`);
  await step("geki › ボタン「園内に共有」→ 共有した台本を項目ごとに確認", { screen: "geki" });

  await draftEditor.getByRole("button", { name: "共有を解除", exact: true }).click();
  await shared.waitFor({ state: "detached" });

  await generate("劇脚本を再生成", "/regenerations");
  expect(currentRunId() !== firstRunId, "再生成で別の run になるはず");
  expect(await titleField.inputValue() === GENERATED_TITLE, `再生成は新しい下書きを開くはず: ${await titleField.inputValue()}`);
  await step("geki › ボタン「劇脚本を再生成」→ 新しい下書き", { screen: "geki" });

  await page.goto(`/runs/${encodeURIComponent(firstRunId)}?organizationId=${encodeURIComponent(new URL(page.url()).searchParams.get("organizationId") ?? "")}`);
  const result = page.getByRole("region", { name: "結果本文" });
  await result.waitFor({ timeout: 60_000 });
  const resultTerms = (await result.getByRole("term").allTextContents()).join("/");
  expect(resultTerms === SECTION_LABELS, `結果本文は劇脚本の項目名で表示するはず: ${resultTerms}`);
  const content = await result.textContent();
  expect(content.includes(GENERATED_TITLE) && !/[{}]|local-result:|"\w+":/u.test(content), `結果本文にJSONや内部の参照IDを出さないはず: ${content}`);
  await step("最初の run の結果本文を項目ごとに確認", { screen: "run" });

  await page.getByRole("link", { name: "この結果を編集する", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/ai/geki" && url.searchParams.get("runId") === firstRunId);
  await draftEditor.getByText(/^下書き 改訂 4・保存した版 1\/20$/u).waitFor({ timeout: 60_000 });
  expect(await titleField.inputValue() === EDITED_TITLE, `保存した下書きを開き直すはず: ${await titleField.inputValue()}`);
  const reopenedRoles = await castRegion.getByRole("textbox", { name: "役名", exact: true }).evaluateAll((inputs) => inputs.map((input) => input.value));
  expect(reopenedRoles.join("/") === "おじいさん/いぬ/ねずみ/かぶ", `足した役も保存されているはず: ${reopenedRoles.join("/")}`);
  await step("run › 「この結果を編集する」→ 保存した台本の下書きを開き直す", { screen: "geki" });

  const copyDraft = draftEditor.getByRole("button", { name: "コピー", exact: true });
  const copiedDraft = await copiedAfter({ page, expect }, async () => {
    await copyDraft.click();
    await copyDraft.locator(".jelly-done-mark[data-done]").waitFor();
  });
  const headings = copiedDraft.split("\n").filter((line) => line.startsWith("■")).join("/");
  expect(headings === SECTION_LABELS.split("/").map((label) => `■${label}`).join("/"), `下書きの全体のコピーに項目の見出しが付くはず: ${headings}`);
  await step("geki › 下書きのボタン「コピー」→ 項目の見出しつきの台本", { screen: "geki" });

  await draftEditor.getByRole("button", { name: "園内に共有", exact: true }).click();
  await shared.waitFor();
  await page.getByRole("link", { name: "園の共有", exact: true }).filter({ visible: true }).first().click();
  await page.getByRole("list", { name: "園の共有一覧" }).getByRole("link").filter({ hasText: EDITED_TITLE }).first().click();
  await page.waitForURL((url) => url.pathname.startsWith("/shared/"));
  const copiedShare = await copiedAfter({ page, expect }, async () => {
    await page.getByRole("button", { name: "すべてコピー", exact: true }).click();
    await page.getByText("すべての項目をコピーしました。", { exact: true }).waitFor();
  });
  expect(copiedShare === copiedDraft, `共有からの全体のコピーは、下書きの全体のコピーと同じ文になるはず: ${copiedShare}`);
  await step("shared-artifact › ボタン「すべてコピー」→ 下書きのコピーと同じ、見出しつきの台本", { screen: "shared-artifact" });
}
