import { settleMotion } from "./support/motion.mjs";
import { assertStillOnLoad } from "./support/still-on-load.mjs";

export const feature = "ai-results";
export const screens = ["mail", "runs"];

const GARDEN = "検証ひなた園";
const PAGE_SIZE = 2;
const SLOW_PLAYBACK = 0.05;
const MIDWAY = 0.2;
const HISTORY = /\/organizations\/[^/]+\/ai-runs\?/u;
const REPLIES = [
  ["遠足の持ち物を教えてください。", "水筒とお弁当。"],
  ["園庭開放は中止です。振替日は未定です。", "了解した。振替日が決まってから案内する。"],
  ["発熱のお迎えをお願いします。", "すぐに迎えに行く。"],
];

async function generateMail(page, [original, points]) {
  await page.goto("/ai/mail");
  await page.getByRole("heading", { name: "返信の材料を入力", exact: true }).waitFor();
  await page.getByLabel("受信したメール").fill(original);
  await page.getByLabel("返信で伝える要点").fill(points);
  await page.getByRole("button", { name: "確認へ進む", exact: true }).click();
  await page.getByRole("button", { name: "確認して続ける", exact: true }).click();
  await page.getByRole("heading", { name: "入力内容を確認しました", exact: true }).waitFor();
  await page.getByRole("button", { name: "返信文面を生成", exact: true }).click();
  await page.getByRole("region", { name: "下書きの編集と保存" }).getByText("下書きを保存しました。", { exact: true }).waitFor({ timeout: 60_000 });
}

function smallPages(page) {
  return page.route(HISTORY, (route) => {
    const url = new URL(route.request().url());
    url.searchParams.set("limit", String(PAGE_SIZE));
    return route.continue({ url: url.toString() });
  });
}

function cssAnimation(locator) {
  return locator.evaluate((element) => {
    const style = getComputedStyle(element);
    return { name: style.animationName, duration: style.animationDuration };
  });
}

function scriptedAnimations(locator) {
  return locator.evaluate((element) => element.getAnimations()
    .filter((animation) => !(animation instanceof CSSAnimation) && !(animation instanceof CSSTransition))
    .map((animation) => ({
      properties: [...new Set(animation.effect.getKeyframes().flatMap((frame) => Object.keys(frame).filter((key) => !["offset", "computedOffset", "easing", "composite"].includes(key))))].sort(),
      duration: animation.effect.getTiming().duration,
    })));
}

function runningInList(list) {
  return list.evaluate((element) => element.getAnimations({ subtree: true })
    .filter((animation) => !(animation instanceof CSSTransition) && (animation.playState === "running" || animation.playState === "paused"))
    .map((animation) => animation instanceof CSSAnimation ? animation.animationName : "script"));
}

function watchList(list) {
  return list.evaluate((element) => {
    element.dataset.driveWatched = "true";
    const started = [];
    element.addEventListener("animationstart", (event) => { started.push(event.animationName); });
    window.__driveListStarts = started;
  });
}

function listAfterWatch(list) {
  return list.evaluate((element) => ({
    same: element.dataset.driveWatched === "true",
    started: [...(window.__driveListStarts ?? [])],
    scripted: element.getAnimations({ subtree: true }).filter((animation) => !(animation instanceof CSSAnimation) && !(animation instanceof CSSTransition)).length,
  }));
}

function tokenMs(page, token) {
  return page.evaluate((name) => Number.parseInt(getComputedStyle(document.documentElement).getPropertyValue(name), 10), token);
}

async function loadMoreHalfway(page, cdp, list, step, label) {
  await cdp.send("Animation.setPlaybackRate", { playbackRate: SLOW_PLAYBACK });
  try {
    await page.getByRole("button", { name: "さらに読み込む", exact: true }).click();
    const arrived = list.getByRole("listitem").nth(PAGE_SIZE);
    await arrived.waitFor();
    await arrived.evaluate((element, ratio) => {
      for (const animation of element.getAnimations()) {
        animation.pause();
        animation.currentTime = animation.effect.getTiming().duration * ratio;
      }
    }, MIDWAY);
    await step(label, { screen: "runs" });
    return arrived;
  } finally {
    await cdp.send("Animation.setPlaybackRate", { playbackRate: 1 });
  }
}

export default async function runsListMotion({ page, run, step, login, signedInHome, seed, expect }) {
  expect(run.synthetic, "`launch --synthetic` で起動した run が必要");
  const user = await seed({ verified: true, garden: GARDEN, role: "owner", name: "検証 一覧の動き" });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();
  for (const reply of REPLIES) await generateMail(page, reply);
  await step("mail › 返信を3件生成して履歴を作る", { screen: "mail" });

  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Animation.enable");
  const [base, swap] = await Promise.all([tokenMs(page, "--motion-base"), tokenMs(page, "--motion-toggle")]);
  const history = page.getByRole("list", { name: "AI実行履歴" });
  const rows = history.getByRole("listitem");

  await smallPages(page);
  const opened = await assertStillOnLoad(page, "arriving-row", {
    load: () => page.goto("/runs"),
    loaded: () => rows.nth(PAGE_SIZE - 1).waitFor(),
  });
  await step(`runs を開く → 履歴の読み込み完了まで、行は1つも個別に動かない（${opened.frames} フレーム、行 ${opened.seen}）`, { screen: "runs" });
  expect(await rows.count() === PAGE_SIZE, `1ページ目は ${PAGE_SIZE} 行のはず: ${await rows.count()}`);
  const first = await cssAnimation(history);
  expect(first.name === "motion-rise" && first.duration === `${base / 1000}s`, `最初の一覧は --motion-base の motion-rise で入るはず: ${JSON.stringify(first)}`);
  const firstRows = await Promise.all([0, 1].map((index) => scriptedAnimations(rows.nth(index))));
  expect(firstRows.every((animations) => animations.length === 0), `最初に描いた行は個別に動かないはず: ${JSON.stringify(firstRows)}`);

  await settleMotion(page);
  const arrived = await loadMoreHalfway(page, cdp, history, step, "runs › ボタン「さらに読み込む」→ 増えた行だけが下から現れる途中（20%）");
  const arriving = await scriptedAnimations(arrived);
  expect(arriving.length > 0 && arriving.every(({ duration }) => duration === base), `増えた行は --motion-base の長さで動くはず: ${JSON.stringify(arriving)}`);
  expect(arriving.some(({ properties }) => properties.includes("transform")) && arriving.some(({ properties }) => properties.includes("opacity")), `増えた行は位置と透明度で現れるはず: ${JSON.stringify(arriving)}`);
  const oldRows = await Promise.all([0, 1].map((index) => scriptedAnimations(rows.nth(index))));
  expect(oldRows.every((animations) => animations.length === 0), `読み込み済みの行は動かないはず: ${JSON.stringify(oldRows)}`);
  const duringLoad = await runningInList(history);
  expect(duringLoad.every((name) => name === "script"), `さらに読み込むで一覧の入りの動きをやり直さないはず: ${duringLoad.join(",")}`);
  await arrived.evaluate((element) => {
    for (const animation of element.getAnimations()) animation.play();
  });
  await settleMotion(page);

  await watchList(history);
  await arrived.getByRole("button", { name: "メール返信をピン留め", exact: true }).click();
  await page.getByRole("status").filter({ hasText: "をピン留めしました。" }).waitFor();
  await rows.first().getByText("ピン留め", { exact: true }).waitFor();
  const afterPin = await listAfterWatch(history);
  expect(afterPin.same && afterPin.started.length === 0 && afterPin.scripted === 0, `ピン留めで先頭へ移しても、一覧は作り直さず、一覧と行は動きをやり直さないはず: ${JSON.stringify(afterPin)}`);
  await step("runs › 増えた行をピン留め → 先頭へ移り、動きはやり直さない", { screen: "runs" });

  await page.getByRole("radio", { name: "メール返信", exact: true }).check();
  await rows.first().waitFor();
  const swapped = await cssAnimation(history);
  expect(await history.getAttribute("class") === "ai-results-history ai-results-history--swapped", "絞り込みの後の一覧は入れ替わりの印を持つはず");
  expect(swapped.name === "motion-fade" && swapped.duration === `${swap / 1000}s` && swap === 150, `絞り込み後の一覧は 150ms の motion-fade で入れ替わるはず: ${JSON.stringify({ swapped, swap })}`);
  await step("runs › AI App「メール返信」→ 一覧は透明度だけで入れ替わる", { screen: "runs" });
  await settleMotion(page);
  await watchList(history);
  await page.getByLabel("処理状態").selectOption("completed");
  await page.getByRole("status").filter({ hasText: "処理状態は読み込み済み" }).waitFor();
  const afterState = await listAfterWatch(history);
  expect(afterState.same && afterState.started.length === 0, `読み込み済みの中で絞る処理状態の切り替えは、一覧を作り直さず動かさないはず（行の入力中の状態を保つ）: ${JSON.stringify(afterState)}`);
  await step("runs › 処理状態「完了」→ 同じ一覧のまま絞り込む", { screen: "runs" });
  await page.getByLabel("処理状態").selectOption("all");
  await page.getByRole("status").filter({ hasText: "ピン留めした結果を先頭にして" }).filter({ hasNotText: "処理状態は読み込み済み" }).waitFor();
  const widened = await listAfterWatch(history);
  expect(widened.same && widened.started.length === 0 && widened.scripted === 0, `処理状態を「すべて」に広げて読み込み済みの行が再び見えても、現れる動きはしないはず: ${JSON.stringify(widened)}`);
  await page.unroute(HISTORY);

  await page.route(HISTORY, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.items = body.items.map((entry, index) => index === 0 ? { ...entry, status: "streaming", settlementStatus: "not_started" } : entry);
    await route.fulfill({ response, json: body });
  });
  await page.goto("/runs");
  const busy = history.locator(".ai-results-status").filter({ hasText: "生成中" });
  await busy.waitFor();
  const pulse = await busy.evaluate((element) => {
    const glow = getComputedStyle(element, "::before");
    return { name: glow.animationName, iterations: glow.animationIterationCount, text: getComputedStyle(element).opacity, tone: element.dataset.tone };
  });
  expect(pulse.tone === "busy" && pulse.name === "motion-breathe" && pulse.iterations === "infinite" && pulse.text === "1", `生成中のチップは背景だけがゆっくり点滅し、文字は薄くならないはず: ${JSON.stringify(pulse)}`);
  const done = await history.locator(".ai-results-status").filter({ hasText: "完了" }).first().evaluate((element) => getComputedStyle(element, "::before").animationName);
  expect(done === "none", `完了のチップは点滅しないはず: ${done}`);
  await step("runs › 生成中の結果のチップがゆっくり点滅する（応答の状態だけを生成中に置き換え）", { screen: "runs" });
  await page.unroute(HISTORY);

  await page.emulateMedia({ reducedMotion: "reduce" });
  await smallPages(page);
  await page.goto("/runs");
  await rows.nth(PAGE_SIZE - 1).waitFor();
  expect((await cssAnimation(history)).name === "motion-fade", "reduced-motion の一覧は透明度だけで入るはず");
  await page.getByRole("button", { name: "さらに読み込む", exact: true }).click();
  await rows.nth(PAGE_SIZE).waitFor();
  const reduced = await scriptedAnimations(rows.nth(PAGE_SIZE));
  expect(reduced.some(({ properties }) => properties.includes("opacity")) && reduced.every(({ properties }) => !properties.includes("transform")), `reduced-motion の増えた行は透明度だけで現れ、位置を動かさないはず: ${JSON.stringify(reduced)}`);
  await step("reduced-motion の runs › さらに読み込む → 増えた行は位置を動かさない", { screen: "runs" });
  await page.unroute(HISTORY);
  await cdp.detach();
}
