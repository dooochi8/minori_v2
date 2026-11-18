export const feature = "ai-compose";
export const screens = ["mail", "runs", "run"];

export default async function aiMailGenerate({ page, run, step, login, account, options, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  const fixture = {
    input: { originalEmail: "園庭開放は中止です。振替日は未定です。", replyPoints: "了解した。振替日が決まってから案内する。" },
    draft: { subject: "園庭開放の中止について" },
  };
  expect(await login(user) === 200, "ログインに失敗した");
  await page.getByText("SIGNED IN", { exact: true }).waitFor();

  await page.goto("/ai/mail");
  await page.getByRole("heading", { name: "返信の材料を入力", exact: true }).waitFor();
  await page.getByLabel("受信したメール").fill(fixture.input.originalEmail);
  await page.getByLabel("返信で伝える要点").fill(fixture.input.replyPoints);
  await step("mail に材料を入力", { screen: "mail" });

  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("heading", { name: "個人情報の確認", exact: true }).waitFor();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("heading", { name: "入力内容を確認しました", exact: true }).waitFor();
  await step("mail › ボタン「確認して続ける」→ 生成できる状態", { screen: "mail" });

  const acceptance = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/ai-runs") && response.request().method() === "POST");
  await page.getByRole("button", { name: "返信文面を生成", exact: true }).click();
  const acceptanceStatus = (await acceptance).status();
  expect(acceptanceStatus === 202, `実行の受付は202のはず: ${acceptanceStatus}`);
  await page.getByRole("heading", { name: "生成した返信文面", exact: true }).waitFor({ timeout: 60_000 });
  await page.getByText("元の件名・本文を確認する", { exact: true }).click();
  const generated = await page.getByRole("region", { name: "生成した返信文面" }).textContent();
  expect(generated.includes(fixture.draft.subject), `合成Providerの件名が表示されるはず: ${generated}`);
  const editor = page.getByRole("region", { name: "下書きの編集と保存" });
  await editor.getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 30_000 });
  expect(await editor.getByRole("alert").count() === 0, `下書きエディタにエラーが出ている: ${await editor.textContent()}`);
  await step("mail › ボタン「返信文面を生成」→ 生成した返信文面と下書きエディタ", { screen: "mail" });

  await page.goto("/runs");
  const item = page.getByRole("list", { name: "AI実行履歴" }).getByRole("link").first();
  await item.waitFor();
  await step("runs に実行が並ぶ", { screen: "runs" });

  await item.click();
  await page.waitForURL((url) => url.pathname.startsWith("/runs/"));
  await page.getByRole("heading", { name: "結果本文", exact: true }).waitFor({ timeout: 60_000 });
  const content = await page.getByRole("region", { name: "結果本文" }).textContent();
  expect(content.includes(fixture.draft.subject), `結果本文に合成Providerの出力が入るはず: ${content}`);
  await step("履歴の項目 → run の結果本文", { screen: "run" });
}
