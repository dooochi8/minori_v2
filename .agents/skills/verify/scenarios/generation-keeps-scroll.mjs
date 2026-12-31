import { withCleanup } from "./support/cleanup.mjs";
import { COMPOSE_FILLS } from "./support/compose-inputs.mjs";
import { AI_RUN_STATUS, holdAcceptance, holdRequests } from "./support/held-acceptance.mjs";
import { settleMotion } from "./support/motion.mjs";

export const feature = "ai-compose";
export const screens = ["mail", "nurie", "youroku", "seisaku", "kotoba", "otayori", "geki"];

const DRAFT_OPENING = /\/api\/v1\/artifacts\/[^/]+\/drafts$/u;
const TEXT_RESULT = { label: "下書きを作っています", resultText: "下書きを保存しました。", opensDraft: true };
const MAIL = { screen: "mail", inputHeading: "返信の材料を入力", button: "返信文面を生成", ...TEXT_RESULT, discards: false };
const NURIE = { screen: "nurie", inputHeading: "ぬりえの題材を入力", button: "ぬりえを生成", label: "画像を作っています", resultText: "PNGをダウンロード", opensDraft: false, discards: true };
const YOUROKU = { screen: "youroku", inputHeading: "指導要録の材料を入力", button: "指導要録を生成", ...TEXT_RESULT, discards: false };
const SEISAKU = { screen: "seisaku", inputHeading: "製作の材料を入力", button: "製作レシピを生成", ...TEXT_RESULT, discards: false };
const KOTOBA = { screen: "kotoba", inputHeading: "言葉や状況を入力", button: "言い方を生成", ...TEXT_RESULT, discards: false };
const OTAYORI = { screen: "otayori", inputHeading: "お便りの材料を入力", button: "お便りを生成", ...TEXT_RESULT, discards: false };
const GEKI = { screen: "geki", inputHeading: "劇の条件を入力", button: "劇脚本を生成", ...TEXT_RESULT, discards: true };

const NO_INSETS = Object.freeze({ top: 0, right: 0, bottom: 0, left: 0 });
const PHONE = { name: "幅 390", width: 390, height: 844, insets: NO_INSETS };
const DESKTOP = { name: "幅 1280", width: 1280, height: 800, insets: NO_INSETS };
const NOTCHED_PHONE = { name: "幅 402・上のセーフエリア 62px", width: 402, height: 874, insets: { top: 62, right: 0, bottom: 34, left: 0 } };

const CASES = Object.freeze([
  { viewport: PHONE, target: MAIL, moves: false, regenerate: { button: "返信文面を再生成", moves: false } },
  { viewport: PHONE, target: NURIE, moves: false },
  { viewport: PHONE, target: SEISAKU, moves: true, regenerate: { button: "製作レシピを再生成", moves: true } },
  { viewport: PHONE, target: KOTOBA, moves: true, regenerate: { button: "言い方を再生成", moves: true } },
  { viewport: PHONE, target: OTAYORI, moves: true, regenerate: { button: "お便りを再生成", moves: true } },
  { viewport: PHONE, target: GEKI, moves: false, regenerate: { button: "劇脚本を再生成", moves: true } },
  { viewport: DESKTOP, target: MAIL, moves: true },
  { viewport: DESKTOP, target: NURIE, moves: true },
]);

function readPosition(page, { insets }) {
  return page.evaluate(({ top, bottom }) => {
    const box = document.querySelector(".generation-progress")?.getBoundingClientRect();
    const navigation = document.querySelector(".bottom-navigation")?.getBoundingClientRect();
    const visibleBottom = navigation !== undefined && navigation.height > 0 ? navigation.top : innerHeight - bottom;
    return {
      scrollY: Math.round(scrollY),
      progressTop: box === undefined ? null : Math.round(box.top),
      shown: box !== undefined && box.top >= top && box.bottom <= visibleBottom,
    };
  }, insets);
}

async function scrollTo(page, viewport, top) {
  await page.evaluate((target) => { window.scrollTo({ top: target, behavior: "instant" }); }, top);
  return readPosition(page, viewport);
}

async function confirmInputs(page, target) {
  await page.goto(`/ai/${target.screen}`);
  await page.getByRole("heading", { name: target.inputHeading, exact: true }).waitFor();
  await COMPOSE_FILLS[target.screen](page);
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
}

async function generate({ page, step, expect }, target, viewport, { button = target.button, moves, staysAtBottom = false }) {
  const where = `${target.screen}（${viewport.name}）`;
  const generateButton = page.getByRole("button", { name: button, exact: true });
  await generateButton.waitFor();
  await settleMotion(page);
  await generateButton.evaluate((element) => { element.scrollIntoView({ block: "center" }); });
  const before = await readPosition(page, viewport);
  const from = page.url();

  const acceptance = await holdAcceptance(page);
  const status = await holdRequests(page, { method: "GET", path: AI_RUN_STATUS });
  const draft = await holdRequests(page, { method: "POST", path: DRAFT_OPENING });
  await withCleanup(async () => {
    await generateButton.click();
    const progress = page.locator(".generation-progress");
    await progress.getByText(target.label, { exact: true }).waitFor();
    const line = await progress.elementHandle();
    await settleMotion(page);
    const pressed = await readPosition(page, viewport);
    expect(pressed.shown, `${where}: 「${button}」を押したら「${target.label}」が画面の中に見えるはず: ${JSON.stringify({ before, pressed })}`);
    expect((pressed.scrollY !== before.scrollY) === moves, `${where}: 「${button}」を押したとき、画面は${moves ? "表示が見えるところまで動く" : "動かない"}はず: ${JSON.stringify({ before, pressed })}`);
    expect(pressed.scrollY > 0, `${where}: 画面を下へ送った位置で確かめるはず: ${JSON.stringify(pressed)}`);
    await step(`${where} › ボタン「${button}」→ 「${target.label}」が見える（画面の位置 ${before.scrollY}→${pressed.scrollY}px、表示の上端 ${pressed.progressTop}px）`, { screen: target.screen, fullPage: false });

    expect((await acceptance.release()).status() === 202, `${where}: 生成の受付は202のはず`);
    await page.waitForURL((url) => url.href !== from && url.searchParams.has("runId"));
    await status.asked;
    const accepted = await readPosition(page, viewport);
    expect(accepted.scrollY === pressed.scrollY && accepted.progressTop === pressed.progressTop && accepted.shown, `${where}: 受け付けても画面の位置と表示の位置を変えず、「${target.label}」が見えたままのはず: ${JSON.stringify({ pressed, accepted })}`);
    expect(await line.evaluate((element) => element.isConnected), `${where}: 受け付けたあとも同じ表示を続け、経過秒を0に戻さないはず`);
    await step(`${where} › 受付 → 画面の位置は ${accepted.scrollY}px のまま、「${target.label}」が見えている`, { screen: target.screen, fullPage: false });
    if (staysAtBottom) {
      const bottom = await scrollTo(page, viewport, await page.evaluate(() => document.documentElement.scrollHeight));
      expect(bottom.progressTop >= viewport.insets.top, `${where}: 生成中に一番下まで送っても、「${target.label}」が上のセーフエリアに隠れないはず: ${JSON.stringify({ accepted, bottom })}`);
      await scrollTo(page, viewport, accepted.scrollY);
    }

    status.release();
    await progress.waitFor({ state: "detached" });
    if (target.opensDraft) {
      await draft.asked;
      const opening = await readPosition(page, viewport);
      expect(opening.scrollY === pressed.scrollY, `${where}: 結果が届いて下書きを開いている間も、画面の位置を変えないはず: ${JSON.stringify({ pressed, opening })}`);
    }
    draft.release();
    await page.locator(".compose-layout__result").getByText(target.resultText, { exact: true }).waitFor();
    const done = await readPosition(page, viewport);
    expect(done.scrollY === pressed.scrollY, `${where}: 生成が終わっても画面の位置を変えないはず: ${JSON.stringify({ pressed, done })}`);
  }, async () => {
    await acceptance.dispose();
    await status.dispose();
    await draft.dispose();
  });
}

async function returnToResult({ page, step, signedInHome, expect }, target, viewport) {
  const where = `${target.screen}（${viewport.name}）`;
  const heading = page.getByRole("heading", { name: target.inputHeading, exact: true });
  const saved = page.url();
  const left = await readPosition(page, viewport);
  await page.getByRole("navigation").filter({ visible: true }).getByRole("link", { name: "ホーム", exact: true }).evaluate((link) => { link.focus({ preventScroll: true }); });
  const leaving = await readPosition(page, viewport);
  expect(left.scrollY > 0 && leaving.scrollY === left.scrollY, `${where}: 途中の位置のままホームへ移るはず: ${JSON.stringify({ left, leaving })}`);
  await page.keyboard.press("Enter");
  if (target.discards) await page.getByRole("button", { name: "破棄して移動", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/", { timeout: 5_000 });
  await signedInHome();
  await page.goBack();
  await heading.waitFor();
  const back = await readPosition(page, viewport);
  expect(page.url() === saved && back.scrollY === 0, `${where}: 「戻る」で開いた結果は、これまでどおり一番上から見せるはず: ${JSON.stringify({ left, back })}`);
  await page.goto(saved);
  await heading.waitFor();
  const reopened = await readPosition(page, viewport);
  expect(reopened.scrollY === 0, `${where}: 開き直した結果は、これまでどおり一番上から見せるはず: ${JSON.stringify(reopened)}`);
  await step(`${where} › 位置 ${left.scrollY}px のままホームへ移って「戻る」、結果の URL の開き直し → どちらも一番上から`, { screen: target.screen, fullPage: false });
}

export default async function generationKeepsScroll(context) {
  const { page, run, login, signedInHome, seed, expect } = context;
  expect(run.aiAvailable === true, "`launch --synthetic` か `launch --ai-env` で起動した run が必要");
  const user = await seed({ verified: true, garden: "位置ひかり園", role: "owner" });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();

  for (const { viewport, target, moves, regenerate } of CASES) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await confirmInputs(page, target);
    await generate(context, target, viewport, { moves });
    if (regenerate !== undefined) await generate(context, target, viewport, regenerate);
    await returnToResult(context, target, viewport);
  }

  const devtools = await page.context().newCDPSession(page);
  await page.setViewportSize({ width: NOTCHED_PHONE.width, height: NOTCHED_PHONE.height });
  await devtools.send("Emulation.setSafeAreaInsetsOverride", { insets: NOTCHED_PHONE.insets });
  await confirmInputs(page, YOUROKU);
  await generate(context, YOUROKU, NOTCHED_PHONE, { moves: true });
  await confirmInputs(page, SEISAKU);
  await generate(context, SEISAKU, NOTCHED_PHONE, { moves: true, staysAtBottom: true });
}
