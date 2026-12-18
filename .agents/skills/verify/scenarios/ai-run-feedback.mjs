export const feature = "ai-results";
export const screens = ["mail", "run"];

const GARDEN = "検証もくれん園";

async function generateMail(page, message) {
  await page.goto("/ai/mail");
  await page.getByRole("heading", { name: "返信の材料を入力", exact: true }).waitFor();
  await page.getByLabel("受信したメール").fill(message);
  await page.getByLabel("返信で伝える要点").fill("確認して折り返す。");
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("heading", { name: "入力内容を確認しました", exact: true }).waitFor();
  await page.getByRole("button", { name: "返信文面を生成", exact: true }).click();
  await page.getByRole("heading", { name: "生成した返信文面", exact: true }).waitFor({ timeout: 60_000 });
}

async function openLatestRun(page) {
  await page.goto("/runs");
  const latest = page.getByRole("list", { name: "AI実行履歴" }).getByRole("link").first();
  await latest.waitFor();
  const runId = (await latest.getAttribute("href")).split("?")[0].split("/").at(-1);
  await latest.click();
  await page.getByRole("heading", { name: "結果本文", exact: true }).waitFor({ timeout: 60_000 });
  return runId;
}

function feedbackRequest(page) {
  return page.waitForResponse((response) => new URL(response.url()).pathname === "/api/v1/feedback" && response.request().method() === "POST");
}

export default async function aiRunFeedback({ page, run, step, login, signedInHome, seed, feedbackRows, expect }) {
  expect(run.aiAvailable === true, "`launch --synthetic` か `launch --ai-env` で起動した run が必要");
  const author = await seed({ name: "検証 評価者", verified: true, garden: GARDEN, role: "owner" });
  expect(await login(author) === 200, "ログインに失敗した");
  await signedInHome();

  await generateMail(page, "遠足の持ち物を教えてください。");
  const helpfulRunId = await openLatestRun(page);
  const panel = page.getByRole("region", { name: "この結果の評価" });
  await panel.getByText("評価だけでは、結果の本文は送りません。", { exact: true }).waitFor();
  await step("run › 結果の下に「この結果の評価」と「役に立った」「よくなかった」", { screen: "run" });

  const helpfulSent = feedbackRequest(page);
  await panel.getByRole("button", { name: "役に立った", exact: true }).click();
  const helpfulBody = (await helpfulSent).request().postDataJSON();
  expect(JSON.stringify(helpfulBody) === JSON.stringify({ run_id: helpfulRunId, rating: 1 }), `評価だけは run_id と rating だけを送るはず: ${JSON.stringify(helpfulBody)}`);
  await panel.getByRole("status").filter({ hasText: "評価を送りました。" }).waitFor();
  expect(await panel.getByRole("button", { name: "役に立った", exact: true }).getAttribute("aria-pressed") === "true", "選んだ評価が押された状態になるはず");
  expect(await panel.getByText("改善のために本文を提供しますか（任意）").count() === 0, "高評価では本文の提供を求めないはず");
  await step("run › 「役に立った」は評価だけを送り、本文の提供は求めない", { screen: "run" });

  await generateMail(page, "参観日の時間を教えてください。");
  const providedRunId = await openLatestRun(page);
  const unhelpfulSent = feedbackRequest(page);
  await panel.getByRole("button", { name: "よくなかった", exact: true }).click();
  const unhelpfulBody = (await unhelpfulSent).request().postDataJSON();
  expect(JSON.stringify(unhelpfulBody) === JSON.stringify({ run_id: providedRunId, rating: -1 }), `低評価も最初は評価だけを送るはず: ${JSON.stringify(unhelpfulBody)}`);
  await panel.getByRole("heading", { name: "改善のために本文を提供しますか（任意）", exact: true }).waitFor();
  const snapshot = panel.getByRole("region", { name: "提供する本文" });
  await snapshot.getByText("件名", { exact: true }).waitFor();
  const beforeProvide = await feedbackRows(author);
  expect(beforeProvide.every((row) => row.has_snapshot === 0), `提供を選ぶ前は写しが無いはず: ${JSON.stringify(beforeProvide)}`);
  await step("run › 「よくなかった」で評価だけを送り、提供する本文を見せて同意を求める", { screen: "run", fullPage: true });

  await panel.getByRole("button", { name: "この本文を提供する", exact: true }).click();
  await panel.getByRole("status").filter({ hasText: "本文を提供しました。" }).waitFor();
  const provided = (await feedbackRows(author)).find((row) => row.run_id === providedRunId);
  expect(provided?.rating === -1 && provided.has_consent === 1 && provided.has_snapshot === 1, `同意した結果の写しが残るはず: ${JSON.stringify(provided)}`);
  const helpful = (await feedbackRows(author)).find((row) => row.run_id === helpfulRunId);
  expect(helpful?.rating === 1 && helpful.has_snapshot === 0, `高評価の結果に写しは無いはず: ${JSON.stringify(helpful)}`);
  await step("run › 「この本文を提供する」で同意を記録し、その結果の写しだけが残る", { screen: "run" });

  await page.reload();
  await page.getByRole("heading", { name: "結果本文", exact: true }).waitFor({ timeout: 60_000 });
  await panel.getByRole("status").filter({ hasText: "この結果の本文の提供に同意しています。" }).waitFor();
  expect(await panel.getByRole("button", { name: "よくなかった", exact: true }).count() === 0, "提供中は評価を変えさせないはず");
  await step("run › 開き直しても提供中と分かり、「提供を取り消す」を選べる", { screen: "run" });

  await panel.getByRole("button", { name: "提供を取り消す", exact: true }).click();
  await panel.getByRole("status").filter({ hasText: "提供を取り消しました。" }).waitFor();
  const withdrawn = (await feedbackRows(author)).find((row) => row.run_id === providedRunId);
  expect(withdrawn?.rating === -1 && withdrawn.has_snapshot === 0, `撤回で写しが消え、評価は残るはず: ${JSON.stringify(withdrawn)}`);
  await step("run › 「提供を取り消す」で同意を撤回し、写しを削除する（評価は残る）", { screen: "run" });
}
