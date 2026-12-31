export async function generateMail(page, expect) {
  await page.goto("/ai/mail");
  await page.getByRole("heading", { name: "返信の材料を入力", exact: true }).waitFor();
  await page.getByLabel("受信したメール").fill("園庭開放は中止です。振替日は未定です。");
  await page.getByLabel("返信で伝える要点").fill("了解した。振替日が決まってから案内する。");
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("heading", { name: "入力内容を確認しました", exact: true }).waitFor();
  await page.getByRole("button", { name: "返信文面を生成", exact: true }).click();
  await page.getByRole("heading", { name: "生成した返信文面", exact: true }).waitFor({ timeout: 60_000 });
  const editor = page.getByRole("region", { name: "下書きの編集と保存" });
  await editor.getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 30_000 });
  expect(await editor.getByRole("alert").count() === 0, `下書きエディタにエラーが出ている: ${await editor.textContent()}`);
  return editor;
}

export async function share(page, editor, buttonName, expect) {
  const response = page.waitForResponse((candidate) => /\/artifacts\/[^/]+\/shares$/u.test(new URL(candidate.url()).pathname) && candidate.request().method() === "POST");
  await editor.getByRole("button", { name: buttonName, exact: true }).click();
  const status = (await response).status();
  expect(status === 201, `共有の作成は201のはず: ${status}`);
  await editor.getByRole("region", { name: "共有snapshot" }).waitFor();
}
