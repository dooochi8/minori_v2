export const feature = "ai-results";
export const screens = ["mail", "runs"];

function todayInTokyo() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

function shiftDate(date, days) {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function jstDayStartUtc(date) {
  return new Date(Date.parse(`${date}T00:00:00.000+09:00`)).toISOString();
}

function historyRequest(page) {
  return page.waitForResponse((response) =>
    /\/organizations\/[^/]+\/ai-runs$/u.test(new URL(response.url()).pathname) && response.request().method() === "GET");
}

export default async function aiRunsFilter({ page, run, step, login, signedInHome, account, options, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  await page.goto("/ai/mail");
  await page.getByRole("heading", { name: "返信の材料を入力", exact: true }).waitFor();
  await page.getByLabel("受信したメール").fill("遠足の雨天時の予定を教えてください。");
  await page.getByLabel("返信で伝える要点").fill("雨天時は園内で過ごす。");
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("heading", { name: "入力内容を確認しました", exact: true }).waitFor();
  await page.getByRole("button", { name: "返信文面を生成", exact: true }).click();
  await page.getByRole("heading", { name: "生成した返信文面", exact: true }).waitFor({ timeout: 60_000 });
  await step("mail › ボタン「返信文面を生成」→ 履歴の元になる実行を1件作る", { screen: "mail" });

  const history = page.getByRole("list", { name: "AI実行履歴" });
  const initial = historyRequest(page);
  await page.goto("/runs");
  const initialUrl = new URL((await initial).url());
  expect([...initialUrl.searchParams.keys()].join(",") === "limit", `条件なしの問い合わせは limit だけのはず: ${initialUrl.search}`);
  await history.getByRole("link").first().waitFor();
  await step("runs › 条件なしで実行が並ぶ", { screen: "runs" });

  const seisaku = historyRequest(page);
  await page.getByRole("radio", { name: "製作レシピ", exact: true }).check();
  const seisakuResponse = await seisaku;
  expect(new URL(seisakuResponse.url()).searchParams.get("feature") === "seisaku", "AI App の条件をサーバーへ送るはず");
  expect(seisakuResponse.status() === 200, `絞り込みの応答は200のはず: ${seisakuResponse.status()}`);
  await page.getByText("条件に合うAI結果がありません", { exact: true }).waitFor();
  await step("runs › AI App「製作レシピ」→ サーバー側で0件", { screen: "runs" });

  const today = todayInTokyo();
  const mail = historyRequest(page);
  await page.getByRole("radio", { name: "メール返信", exact: true }).check();
  await mail;
  const ranged = historyRequest(page);
  await page.getByLabel("開始日").fill(today);
  const rangedUrl = new URL((await ranged).url());
  expect(rangedUrl.searchParams.get("feature") === "mail" && rangedUrl.searchParams.get("from") === jstDayStartUtc(today), `機能と開始日を一緒に送るはず: ${rangedUrl.search}`);
  await history.getByRole("link").first().waitFor();
  await step(`runs › AI App「メール返信」と開始日 ${today} → 今日の実行が並ぶ`, { screen: "runs" });

  const future = historyRequest(page);
  await page.getByLabel("開始日").fill(shiftDate(today, 1));
  await future;
  await page.getByText("条件に合うAI結果がありません", { exact: true }).waitFor();
  await step("runs › 開始日を明日にする → 0件", { screen: "runs" });

  await page.getByLabel("終了日").fill(today);
  await page.getByText("期間を確認してください", { exact: true }).waitFor();
  await step("runs › 開始日が終了日より後 → 問い合わせずに期間の確認を求める", { screen: "runs" });

  const cleared = historyRequest(page);
  await page.getByRole("button", { name: "絞り込みを解除", exact: true }).first().click();
  const clearedUrl = new URL((await cleared).url());
  expect([...clearedUrl.searchParams.keys()].join(",") === "limit", `解除後は条件なしで問い合わせるはず: ${clearedUrl.search}`);
  await history.getByRole("link").first().waitFor();
  expect(await page.getByLabel("開始日").inputValue() === "", "解除で開始日が空に戻るはず");
  await step("runs › ボタン「絞り込みを解除」→ 条件なしの一覧に戻る", { screen: "runs" });
}
