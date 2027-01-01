import { randomUUID } from "node:crypto";

import { COMPOSE_FILLS } from "./support/compose-inputs.mjs";
import { AI_RUN_ACCEPTANCE } from "./support/held-acceptance.mjs";
import { settleMotion } from "./support/motion.mjs";

export const feature = "ai-compose";
export const screens = ["nurie", "illust"];

const NEW_GENERATION = "新しく生成するときは、入力内容を確認してから、生成ボタンを押してください。";
const UNREADABLE_TITLE = "この実行は、この画面では開けません";

const APPS = {
  nurie: { screen: "nurie", path: "/ai/nurie", name: "ぬりえ", fill: COMPOSE_FILLS.nurie, generate: "ぬりえを生成" },
  illust: { screen: "illust", path: "/ai/illust", name: "イラスト", fill: COMPOSE_FILLS.illust, generate: "イラストを生成" },
};

export default async function aiImageUnreadableRun({ page, run, step, login, signedInHome, seed, expect }) {
  expect(run.aiAvailable === true, "`launch --synthetic` の run が必要");
  const user = await seed({ verified: true, garden: "開けない実行の園", role: "owner" });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  const result = page.locator(".image-generation-panel");
  const check = page.getByRole("button", { name: "状態を再確認", exact: true });
  const history = result.getByRole("link", { name: "AI結果の履歴を開く", exact: true });
  const currentRunId = () => new URL(page.url()).searchParams.get("runId");

  const confirm = async (app) => {
    await app.fill(page);
    await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
    await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
    await page.getByRole("heading", { name: "入力内容を確認しました", exact: true }).waitFor();
  };
  const generate = async (app, openedRunId) => {
    const accepted = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith("/ai-runs") && response.request().method() === "POST");
    await page.getByRole("button", { name: app.generate, exact: true }).click();
    const response = await accepted;
    expect(response.status() === 202, `${app.screen} の受付は202のはず: ${response.status()}`);
    expect(!response.request().postDataJSON().parent_run_id, `${app.screen}: 開けない実行を親にしないはず`);
    await page.waitForURL((url) => url.searchParams.has("runId") && url.searchParams.get("runId") !== openedRunId);
    await result.getByRole("img").waitFor({ timeout: 60_000 });
    return currentRunId();
  };
  const openRun = async (app, runId, status) => {
    const answered = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(`/ai-runs/${runId}`));
    await page.goto(`${app.path}?${new URLSearchParams({ organizationId: user.garden.organizationId, runId })}`);
    expect((await answered).status() === status, `${app.screen}: 実行の取得は ${status} のはず`);
  };
  const assertHistoryOnOwnLine = async (app) => {
    const sharesLine = await history.evaluate((link) => {
      const text = document.createRange();
      text.selectNodeContents(link.previousSibling);
      return text.getBoundingClientRect().bottom > link.getBoundingClientRect().top;
    });
    expect(!sharesLine, `${app.screen}: 「AI結果の履歴を開く」は説明の下の行に出るはず`);
  };
  const assertUnreadable = async (app, reason) => {
    await result.getByRole("heading", { name: UNREADABLE_TITLE, exact: true }).waitFor();
    await result.getByText(NEW_GENERATION, { exact: false }).waitFor();
    const text = await result.innerText();
    expect(text.includes(reason), `${app.screen}: 読み直しで直らない理由を伝えるはず: ${text}`);
    expect(await check.count() === 0, `${app.screen}: 押しても変わらない「状態を再確認」は出さないはず`);
    await history.waitFor();
    await settleMotion(page);
  };
  const refuseAcceptance = async (app, status, body) => {
    await page.goto(app.path);
    await confirm(app);
    await page.route(AI_RUN_ACCEPTANCE, (route) => route.request().method() === "POST" ? route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) }) : route.fallback());
    await page.getByRole("button", { name: app.generate, exact: true }).click();
    await history.waitFor();
    await page.unroute(AI_RUN_ACCEPTANCE);
    await settleMotion(page);
    expect(await check.count() === 0, `${app.screen}: 読み直せる実行がないので「状態を再確認」は出ないはず`);
    return result.innerText();
  };

  await page.goto(APPS.nurie.path);
  await confirm(APPS.nurie);
  let otherAppRunId = await generate(APPS.nurie, null);

  for (const app of [APPS.illust, APPS.nurie]) {
    await openRun(app, otherAppRunId, 200);
    await assertUnreadable(app, `${app.name}の実行ではありません。`);
    await assertHistoryOnOwnLine(app);
    await step(`${app.screen} › 別の機能の実行の URL を開く → 開けない理由・履歴のリンク・新しく生成する進み方`, { screen: app.screen });
    await confirm(app);
    otherAppRunId = await generate(app, otherAppRunId);
    await step(`${app.screen} › そのまま入力を確認して「${app.generate}」→ 新しい実行の画像を表示`, { screen: app.screen });

    await openRun(app, randomUUID(), 404);
    await assertUnreadable(app, "見つからない実行です。");
    await assertHistoryOnOwnLine(app);
    await step(`${app.screen} › 見つからない実行の URL を開く → 読み直しても変わらないことを伝える`, { screen: app.screen });

    const unconfirmed = await refuseAcceptance(app, 500, {});
    expect(unconfirmed.includes("もう一度送る前に、AI結果の履歴で、今回の生成が残っていないか確認してください。"), `${app.screen}: 受付不明のとき、結果の欄は履歴での確認を案内するはず: ${unconfirmed}`);
    await assertHistoryOnOwnLine(app);
    await step(`${app.screen} › 受付が500で終わる → 結果の欄は履歴での確認だけを案内`, { screen: app.screen });

    const conflict = await refuseAcceptance(app, 409, { error: { code: "CONFLICT", message: "conflict" } });
    expect(conflict.includes("生成を開始できませんでした"), `${app.screen}: 409 は断られたと伝えるはず: ${conflict}`);
    await assertHistoryOnOwnLine(app);
    await step(`${app.screen} › 受付が409で断られる → 同じ欄に履歴のリンク`, { screen: app.screen });
  }
}
