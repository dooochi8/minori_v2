export const feature = "ai-compose";
export const screens = ["mail", "runs", "run"];

export default async function aiMailGenerate({ page, run, step, login, signedInHome, account, options, expect }) {
  expect(run.aiAvailable === true, "`launch --synthetic` か `launch --ai-env` で起動した run が必要");
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  const fixture = {
    input: { originalEmail: "園庭開放は中止です。振替日は未定です。", replyPoints: "了解した。振替日が決まってから案内する。" },
    draft: { subject: "園庭開放の中止について" },
  };
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  await page.goto("/ai/mail");
  await page.getByRole("heading", { name: "返信の材料を入力", exact: true }).waitFor();
  const replyPointsExample = await page.getByLabel("返信で伝える要点").getAttribute("placeholder");
  expect(typeof replyPointsExample === "string" && replyPointsExample.includes("\n") && !replyPointsExample.includes("\\n"), `返信で伝える要点の入力例は改行され、「\\n」を表示しないはず: ${JSON.stringify(replyPointsExample)}`);
  await step("mail の入力例が改行されて表示される", { screen: "mail" });
  await page.getByLabel("受信したメール").fill(fixture.input.originalEmail);
  await page.getByLabel("返信で伝える要点").fill(fixture.input.replyPoints);
  expect(await page.getByLabel("受信したメール").inputValue() === fixture.input.originalEmail, "受信したメールに入れた材料が残っているはず");
  expect(await page.getByLabel("返信で伝える要点").inputValue() === fixture.input.replyPoints, "返信で伝える要点に入れた材料が残っているはず");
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

  const share = page.waitForResponse((response) => /\/artifacts\/[^/]+\/shares$/u.test(new URL(response.url()).pathname) && response.request().method() === "POST");
  await editor.getByRole("button", { name: "園内に共有", exact: true }).click();
  const shareResponse = await share;
  expect(shareResponse.ok(), `共有の応答は成功のはず: ${shareResponse.status()}`);
  const shared = editor.getByRole("region", { name: "共有snapshot" });
  await shared.waitFor();
  expect(await shared.getByRole("term").allTextContents().then((terms) => terms.join("/")) === "件名/本文", "共有の確認欄は件名と本文の見出しで表示するはず");
  const sharedText = await shared.textContent();
  expect(sharedText.includes(fixture.draft.subject) && !/[{}]|共有ID|"subject"/u.test(sharedText), `共有の確認欄にJSONや共有IDを出さないはず: ${sharedText}`);
  await step("mail › ボタン「園内に共有」→ 共有した内容を件名と本文で確認", { screen: "mail" });
  await editor.getByRole("button", { name: "共有を解除", exact: true }).click();
  await shared.waitFor({ state: "detached" });

  await page.goto("/runs");
  const item = page.getByRole("list", { name: "AI実行履歴" }).getByRole("link").first();
  await item.waitFor();
  await step("runs に実行が並ぶ", { screen: "runs" });

  await item.click();
  await page.waitForURL((url) => url.pathname.startsWith("/runs/"));
  await page.getByRole("heading", { name: "結果本文", exact: true }).waitFor({ timeout: 60_000 });
  const content = await page.getByRole("region", { name: "結果本文" }).textContent();
  expect(content.includes(fixture.draft.subject), `結果本文に合成Providerの出力が入るはず: ${content}`);
  const result = page.getByRole("region", { name: "結果本文" });
  expect(await result.getByRole("term").allTextContents().then((terms) => terms.join("/")) === "件名/本文", "結果本文は件名と本文の見出しで表示するはず");
  expect(!/[{}]|local-result:|"subject"/u.test(content), `結果本文にJSONや内部の参照IDを出さないはず: ${content}`);
  await step("履歴の項目 → run の結果本文", { screen: "run" });
}
