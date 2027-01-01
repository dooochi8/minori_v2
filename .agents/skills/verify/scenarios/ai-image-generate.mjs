import { open } from "node:fs/promises";
import { COMPOSE_FILLS } from "./support/compose-inputs.mjs";
import { AI_RUN_ACCEPTANCE } from "./support/held-acceptance.mjs";
import { settleMotion } from "./support/motion.mjs";

export const feature = "ai-compose";
export const screens = ["nurie", "illust", "runs", "run"];

const PNG_SIGNATURE = "89504e470d0a1a0a";

const HISTORY_CHECK = "生成を受け付けたか確認できません。もう一度送る前に、「AI結果の履歴を開く」から、今回の生成が履歴に残っていないか確認してください。履歴へ移ると、入力した内容は消えます。";

const APPS = [
  {
    screen: "nurie",
    path: "/ai/nurie",
    inputHeading: "ぬりえの題材を入力",
    fill: COMPOSE_FILLS.nurie,
    generate: "ぬりえを生成",
    regenerate: "別のぬりえを生成",
    firstField: "nurie-theme",
    unconfirmed: "状態の再確認が必要です",
  },
  {
    screen: "illust",
    path: "/ai/illust",
    inputHeading: "イラストの題材を入力",
    fill: COMPOSE_FILLS.illust,
    generate: "イラストを生成",
    regenerate: "別のイラストを生成",
    firstField: "illust-content",
    unconfirmed: "実行状態の確認が必要です",
  },
];

export default async function aiImageGenerate({ page, run, step, login, signedInHome, account, options, expect }) {
  expect(run.aiAvailable === true, "`launch --synthetic`、または nurie・illust を合成Providerで公開した `launch --ai-env` の run が必要");
  const user = account(options.as);
  expect(user.verified && user.garden, "seed-user --verified --garden <園名> で作った利用者が必要");
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  const image = page.getByRole("region", { name: /の生成結果$/u });
  const acceptance = (path) => page.waitForResponse((response) => new URL(response.url()).pathname.endsWith(path) && response.request().method() === "POST");
  const showImage = async () => {
    await image.getByRole("img").waitFor({ timeout: 60_000 });
    const size = await image.getByRole("img").evaluate(async (element) => {
      if (!element.complete) await new Promise((resolve) => element.addEventListener("load", resolve, { once: true }));
      return { complete: element.complete, width: element.naturalWidth, height: element.naturalHeight };
    });
    expect(size.complete && size.width === 1024 && size.height === 1024, `保存した画像を 1024×1024 で表示するはず: ${JSON.stringify(size)}`);
  };

  const confirmInput = async () => {
    await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
    await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
    await page.getByRole("heading", { name: "入力内容を確認しました", exact: true }).waitFor();
  };
  const openConfirmed = async (app) => {
    await page.goto(app.path);
    await page.getByRole("heading", { name: app.inputHeading, exact: true }).waitFor();
    await app.fill(page);
    await confirmInput();
  };

  const runIds = [];
  for (const app of APPS) {
    await openConfirmed(app);
    const firstField = page.locator(`#${app.firstField}`);
    const written = await firstField.inputValue();
    const back = page.getByRole("button", { name: "入力に戻る", exact: true });
    await back.focus();
    await back.press("Enter");
    await page.getByRole("heading", { name: "入力内容を確認しました", exact: true }).waitFor({ state: "detached" });
    expect(await firstField.evaluate((element) => element === document.activeElement), `${app.screen}: 確認後の「入力に戻る」で最初の欄 #${app.firstField} にフォーカスが移るはず`);
    expect(written.length > 0 && await firstField.inputValue() === written, `${app.screen}: 入力に戻っても書いた内容が残るはず`);
    await step(`${app.screen} › 確認後の「入力に戻る」を Enter で押す → 書いた内容を残したまま #${app.firstField} へ戻る`, { screen: app.screen });

    await confirmInput();
    await page.route(AI_RUN_ACCEPTANCE, (route) => route.request().method() === "POST" ? route.fulfill({ status: 500, contentType: "application/json", body: "{}" }) : route.continue());
    await page.getByRole("button", { name: app.generate, exact: true }).click();
    const unconfirmed = page.getByRole("button", { name: app.unconfirmed, exact: true });
    await unconfirmed.waitFor();
    expect(await unconfirmed.isDisabled(), `${app.screen}: 受付の成否が分からないあいだは生成を押せないはず`);
    await page.locator(`#${app.screen}-generation-note`).getByText(HISTORY_CHECK, { exact: true }).waitFor();
    await page.getByRole("link", { name: "AI結果の履歴を開く", exact: true }).waitFor();
    await settleMotion(page);
    await step(`${app.screen} › 受付が500で終わる → ボタン「${app.unconfirmed}」と、履歴で確かめる案内`, { screen: app.screen });
    await page.unroute(AI_RUN_ACCEPTANCE);

    await openConfirmed(app);
    const button = page.getByRole("button", { name: app.generate, exact: true });
    expect(await button.isEnabled(), `${app.screen} の生成ボタンは押せるはず（準備中ではない）`);
    await step(`${app.screen} に題材を入力して確認 → 生成ボタンが押せる`, { screen: app.screen });

    const accepted = acceptance("/ai-runs");
    await button.click();
    expect((await accepted).status() === 202, `${app.screen} の受付は202のはず`);
    await page.waitForURL((url) => url.searchParams.has("runId"));
    runIds.push(new URL(page.url()).searchParams.get("runId"));
    await showImage();
    await step(`${app.screen} › ボタン「${app.generate}」→ 保存した画像を表示`, { screen: app.screen });

    const savedMark = image.locator(".jelly-done-mark[data-done]");
    const markShown = savedMark.waitFor({ state: "attached", timeout: 10_000 }).then(() => true, () => false);
    const downloading = page.waitForEvent("download");
    await image.getByRole("button", { name: "PNGをダウンロード", exact: true }).click();
    const download = await downloading;
    const head = Buffer.alloc(8);
    const handle = await open(await download.path(), "r");
    await handle.read(head, 0, 8, 0);
    await handle.close();
    expect(download.suggestedFilename() === "minori-image.png" && head.toString("hex") === PNG_SIGNATURE, `PNGをダウンロードできるはず: ${download.suggestedFilename()}`);
    await image.getByText("ダウンロードを開始しました。", { exact: true }).waitFor();
    expect(await markShown, `${app.screen}: 保存できたらボタンの矢印がチェックに変わるはず`);
    await settleMotion(page);
    await step(`${app.screen} › ボタン「PNGをダウンロード」→ PNGを保存し、矢印がチェックに変わる`, { screen: app.screen });
    await savedMark.waitFor({ state: "detached", timeout: 4_000 });

    const firstRunId = runIds.at(-1);
    const regenerated = acceptance("/ai-runs");
    await page.getByRole("button", { name: app.regenerate, exact: true }).click();
    const regeneratedResponse = await regenerated;
    expect(regeneratedResponse.status() === 202, `${app.screen} の再生成の受付は202のはず`);
    const parentRunId = regeneratedResponse.request().postDataJSON().parent_run_id;
    expect(parentRunId === firstRunId, `再生成は元の Run を親にするはず: ${parentRunId}`);
    await page.waitForURL((url) => url.searchParams.has("runId") && url.searchParams.get("runId") !== firstRunId);
    runIds.push(new URL(page.url()).searchParams.get("runId"));
    await showImage();
    await step(`${app.screen} › ボタン「${app.regenerate}」→ 別の Run の画像を表示`, { screen: app.screen });

    const failedDownload = (url) => url.pathname.endsWith("/content") && url.searchParams.get("download") === "1";
    await page.route(failedDownload, (route) => route.fulfill({ status: 500, contentType: "application/json", body: "{}" }));
    await image.getByRole("button", { name: "PNGをダウンロード", exact: true }).click();
    await image.getByText("ダウンロードできませんでした。", { exact: false }).waitFor();
    expect(await image.locator(".jelly-done-mark[data-done]").count() === 0, `${app.screen}: 保存できなかったときは矢印のままのはず`);
    await page.unroute(failedDownload);
  }

  await page.goto("/runs");
  const items = page.getByRole("list", { name: "AI実行履歴" }).getByRole("link");
  await items.first().waitFor();
  const hrefs = await items.evaluateAll((links) => links.map((link) => link.getAttribute("href")));
  const missing = runIds.filter((runId) => !hrefs.some((href) => href?.includes(runId)));
  expect(runIds.length === 4 && missing.length === 0, `ぬりえ・イラストの生成と再生成の4件が履歴に並ぶはず: ${JSON.stringify(missing)}`);
  await step("runs に生成と再生成の4件の Run が並ぶ", { screen: "runs" });

  await items.first().click();
  await page.waitForURL((url) => url.pathname.startsWith("/runs/"));
  await showImage();
  await step("履歴の項目 → run に保存した画像", { screen: "run" });
}
