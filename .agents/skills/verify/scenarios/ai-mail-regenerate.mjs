export const feature = "ai-compose";
export const screens = ["mail"];

const ORIGINAL_SUBJECT = "園庭開放の中止について";
const EDITED_SUBJECT = "園庭開放の中止と振替日について";

export default async function aiMailRegenerate({ page, run, step, login, signedInHome, account, options, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  const editor = page.getByRole("region", { name: "下書きの編集と保存" });
  const subjectField = editor.getByRole("textbox", { name: "件名", exact: true });
  const currentRunId = () => new URL(page.url()).searchParams.get("runId");
  const waitSaved = async () => {
    await editor.getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 30_000 });
    expect(await editor.getByRole("alert").count() === 0, `下書きエディタにエラーが出ている: ${await editor.textContent()}`);
  };
  const regenerate = async (choice) => {
    const before = currentRunId();
    await page.getByRole("button", { name: "返信文面を再生成", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "編集内容を引き継ぎますか？" });
    await dialog.waitFor();
    const acceptance = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/regenerations") && response.request().method() === "POST");
    await dialog.getByRole("button", { name: choice, exact: true }).click();
    const status = (await acceptance).status();
    expect(status === 202, `再生成の受付は202のはず: ${status}`);
    await page.waitForURL((url) => url.searchParams.get("runId") !== before, { timeout: 30_000 });
    await editor.getByText(/^下書き 改訂 1・/u).waitFor({ timeout: 60_000 });
    await waitSaved();
  };

  await page.goto("/ai/mail");
  await page.getByLabel("受信したメール").fill("園庭開放は中止です。振替日は未定です。");
  await page.getByLabel("返信で伝える要点").fill("了解した。振替日が決まってから案内する。");
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("button", { name: "返信文面を生成", exact: true }).click();
  await page.waitForURL((url) => url.searchParams.has("runId"), { timeout: 30_000 });
  await waitSaved();
  const firstRunId = currentRunId();
  expect(await subjectField.inputValue() === ORIGINAL_SUBJECT, `最初の下書きは生成した件名のはず: ${await subjectField.inputValue()}`);

  await subjectField.fill(EDITED_SUBJECT);
  await waitSaved();
  await step("mail › 下書きの件名を編集して自動保存", { screen: "mail" });

  await regenerate("編集を引き継いで生成");
  const inheritedRunId = currentRunId();
  expect(inheritedRunId !== firstRunId, "再生成で別の run になるはず");
  expect(await subjectField.inputValue() === EDITED_SUBJECT, `引き継いだ下書きは編集した件名のはず: ${await subjectField.inputValue()}`);
  await step("mail › ボタン「返信文面を再生成」→「編集を引き継いで生成」→ 新しい run の下書きに編集を引き継ぐ", { screen: "mail" });

  const kept = page.getByRole("navigation", { name: "この画面で保持している編集" });
  const keptText = await kept.innerText();
  expect(!keptText.includes(firstRunId) && !keptText.includes(inheritedRunId), `戻る表示に内部の結果IDを出さないはず: ${keptText}`);
  expect(keptText.includes("いまは2つ目の結果を開いています。"), `いま開いている結果の番号を示すはず: ${keptText}`);
  const firstLink = kept.getByRole("link", { name: "1つ目の結果の編集へ戻る", exact: true });
  expect(new URL(await firstLink.getAttribute("href"), page.url()).searchParams.get("runId") === firstRunId, "「1つ目の結果」は最初の run を開くはず");
  await firstLink.click();
  await page.waitForURL((url) => url.searchParams.get("runId") === firstRunId);
  await editor.getByText(/^下書き 改訂 2・/u).waitFor({ timeout: 30_000 });
  await waitSaved();
  expect(await subjectField.inputValue() === EDITED_SUBJECT, `最初の run の下書きは保存した編集のはず: ${await subjectField.inputValue()}`);
  const returnedText = await kept.innerText();
  expect(returnedText.includes("いまは1つ目の結果を開いています。") && !returnedText.includes(inheritedRunId), `戻った後も番号で示し、IDを出さないはず: ${returnedText}`);
  const secondLink = kept.getByRole("link", { name: "2つ目の結果の編集へ戻る", exact: true });
  expect(new URL(await secondLink.getAttribute("href"), page.url()).searchParams.get("runId") === inheritedRunId, "「2つ目の結果」は引き継いだ run を開くはず");
  await step("mail › リンク「1つ目の結果の編集へ戻る」→ 最初の run の保存済み下書き（戻る表示は番号だけでIDを出さない）", { screen: "mail" });

  await regenerate("新しい生成結果を使う");
  expect(![firstRunId, inheritedRunId].includes(currentRunId()), "新しい生成結果は3つ目の run になるはず");
  expect(await subjectField.inputValue() === ORIGINAL_SUBJECT, `新しい生成結果の下書きは生成した件名のはず: ${await subjectField.inputValue()}`);
  const thirdRunId = currentRunId();
  const finalText = await kept.innerText();
  expect(finalText.includes("いまは3つ目の結果を開いています。"), `3つ目の結果を開いていると示すはず: ${finalText}`);
  expect([firstRunId, inheritedRunId, thirdRunId].every((id) => !finalText.includes(id)), `戻る表示に内部の結果IDを出さないはず: ${finalText}`);
  const returnTargets = await kept.getByRole("link").evaluateAll((links) => links.map((link) => [link.textContent, new URL(link.href).searchParams.get("runId")]));
  expect(JSON.stringify(returnTargets) === JSON.stringify([["1つ目の結果の編集へ戻る", firstRunId], ["2つ目の結果の編集へ戻る", inheritedRunId]]), `2つの戻る先が番号で見分けられ、それぞれの run を開くはず: ${JSON.stringify(returnTargets)}`);
  await step("mail › ボタン「返信文面を再生成」→「新しい生成結果を使う」→ 生成した件名の下書き（戻る先2つを番号で見分ける）", { screen: "mail" });
}
