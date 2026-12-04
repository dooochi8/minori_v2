export const feature = "ai-compose";
export const screens = ["mail", "runs", "run"];

const ORIGINAL_SUBJECT = "園庭開放の中止について";
const EDITED_SUBJECT = "園庭開放の中止と振替日のご案内";

export default async function aiMailSourceImport({ page, run, step, login, account, options, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await page.getByText("SIGNED IN", { exact: true }).waitFor();

  const editor = page.getByRole("region", { name: "下書きの編集と保存" });
  const subjectField = editor.getByRole("textbox", { name: "件名", exact: true });
  const waitSaved = async () => {
    await editor.getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 30_000 });
    expect(await editor.getByRole("alert").count() === 0, `下書きエディタにエラーが出ている: ${await editor.textContent()}`);
  };

  await page.goto("/ai/mail");
  await page.getByLabel("受信したメール").fill("園庭開放は中止です。振替日は未定です。");
  await page.getByLabel("返信で伝える要点").fill("了解した。振替日が決まってから案内する。");
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("button", { name: "返信文面を生成", exact: true }).click();
  await page.waitForURL((url) => url.searchParams.has("runId"), { timeout: 30_000 });
  await waitSaved();
  const runId = new URL(page.url()).searchParams.get("runId");
  expect(await subjectField.inputValue() === ORIGINAL_SUBJECT, `最初の下書きは生成した件名のはず: ${await subjectField.inputValue()}`);
  await subjectField.fill(EDITED_SUBJECT);
  await waitSaved();
  await step("mail › 生成した下書きの件名を編集して自動保存", { screen: "mail" });

  await page.goto("/runs");
  await page.getByRole("list", { name: "AI実行履歴" }).getByRole("link").first().click();
  await page.waitForURL((url) => url.pathname === `/runs/${runId}`);
  await page.getByRole("heading", { name: "結果本文", exact: true }).waitFor({ timeout: 60_000 });
  const importLink = page.getByRole("link", { name: "この結果を編集する", exact: true });
  await importLink.waitFor();
  await step("run › 精算済みの結果に「この結果を編集する」", { screen: "run" });

  await importLink.click();
  await page.waitForURL((url) => url.pathname === "/ai/mail" && url.searchParams.get("sourceRunId") === runId);
  const source = page.getByRole("region", { name: "確認済みの元出力" });
  await source.waitFor({ timeout: 30_000 });
  const sourceText = await source.textContent();
  expect(sourceText.includes(ORIGINAL_SUBJECT), `元出力には生成した件名が出るはず: ${sourceText}`);
  expect(!sourceText.includes(EDITED_SUBJECT), "元出力は下書きの編集で変わらないはず");
  expect(await editor.count() === 0, "明示の操作の前に下書きを開いてはいけない");
  const navigation = page.getByRole("navigation", { name: /メインナビゲーション|モバイルナビゲーション/u }).filter({ visible: true }).first();
  const currentLabel = (await navigation.locator('[aria-current="page"]').innerText()).replace(/[⌂♧▤✦⚙]/gu, "").trim();
  expect(currentLabel === "AI結果", `AI結果の詳細から来たメール返信はナビのAI結果が選択中のはず: ${currentLabel}`);
  const backHref = await page.getByRole("link", { name: "← AI結果の詳細へ戻る", exact: true }).getAttribute("href");
  expect(backHref === `/runs/${encodeURIComponent(runId)}?organizationId=${encodeURIComponent(new URL(page.url()).searchParams.get("organizationId") ?? "")}`, `戻り先は元の結果の詳細のはず: ${backHref}`);
  await step("run › リンク「この結果を編集する」→ mail に確認済みの元出力（下書きはまだ開かない、ナビ「AI結果」と「← AI結果の詳細へ戻る」）", { screen: "mail" });

  await source.getByRole("link", { name: "件名と本文の下書きを開く", exact: true }).click();
  await page.waitForURL((url) => url.searchParams.get("runId") === runId && !url.searchParams.has("sourceRunId"));
  await waitSaved();
  expect(await subjectField.inputValue() === EDITED_SUBJECT, `保存した編集が残り、元出力で上書きされないはず: ${await subjectField.inputValue()}`);
  await step("mail › リンク「件名と本文の下書きを開く」→ 保存した編集のままの下書き", { screen: "mail" });
}
