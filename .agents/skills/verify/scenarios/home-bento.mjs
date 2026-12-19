import { motionMilliseconds } from "./support/motion.mjs";

export const feature = "home-shell";
export const screens = ["home"];

const GARDEN = "検証ベントー園";
const SLIDE_MS = motionMilliseconds("--motion-slow");
const SETTLE_SLACK_MS = 150;
const WATCH_LIMIT_MS = 1500;
const QUIET_MS = 300;
const REST_FRAMES = 3;
const MIN_SLIDE_FRAMES = 3;
const LEAD = ".ai-app-grid__cell:first-child .ai-app-card h3";
const AI_RUNS = "**/api/v1/organizations/*/ai-runs*";

const cardNames = (page) => page.locator(".home-apps .ai-app-card h3").allInnerTexts();
const leadName = (page) => page.locator(LEAD).innerText();

async function settled(page) {
  await page.waitForFunction(() => [...document.querySelectorAll(".ai-app-grid__cell")].every((cell) => {
    const transform = getComputedStyle(cell).transform;
    return transform === "none" || transform === "matrix(1, 0, 0, 1, 0, 0)";
  }));
}

async function nextFrames(page) {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function startTracking(page, selector) {
  await page.evaluate(({ selector, limitMs, quietMs, restFrames }) => {
    const track = { frames: [], done: false, armedAt: null };
    window.homeBentoTrack = track;
    let start = null;
    let firstMove = null;
    let rest = 0;
    const sample = (now) => {
      if (start === null) start = now;
      const moved = [...document.querySelectorAll(selector)].some((cell) => {
        const transform = getComputedStyle(cell).transform;
        return transform !== "none" && transform !== "matrix(1, 0, 0, 1, 0, 0)";
      });
      track.frames.push({ t: Math.round(now - start), moved });
      if (moved && firstMove === null) firstMove = now;
      rest = moved ? 0 : rest + 1;
      const settledAfterMove = firstMove !== null && rest >= restFrames;
      const quietWithoutMove = firstMove === null && track.armedAt !== null && now - track.armedAt >= quietMs;
      if (settledAfterMove || quietWithoutMove || now - (track.armedAt ?? start) >= limitMs) track.done = true;
      else requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  }, { selector, limitMs: WATCH_LIMIT_MS, quietMs: QUIET_MS, restFrames: REST_FRAMES });
}

async function finishTracking(page) {
  await page.waitForFunction(() => window.homeBentoTrack.done);
  return page.evaluate(() => window.homeBentoTrack.frames);
}

async function trackCell(page, appId, act) {
  await settled(page);
  await startTracking(page, `.ai-app-grid__cell:has(> .ai-app-card--${appId})`);
  await act();
  await page.evaluate(() => { window.homeBentoTrack.armedAt = performance.now(); });
  return finishTracking(page);
}

function slideProblems(frames, { slides }) {
  const moving = frames.filter((frame) => frame.moved);
  if (!slides) return moving.length === 0 ? [] : [`カードの位置が動いた: ${moving[0].t}ms`];
  const problems = [];
  if (moving.length < MIN_SLIDE_FRAMES) problems.push(`カードが新しい位置へ滑らない（動いたフレーム ${moving.length}）`);
  const last = moving.at(-1);
  if (last && last.t - moving[0].t > SLIDE_MS + SETTLE_SLACK_MS) problems.push(`滑る動きが ${SLIDE_MS}ms で終わらない: ${moving[0].t}ms〜${last.t}ms`);
  if (frames.at(-1)?.moved) problems.push(`${WATCH_LIMIT_MS}ms たっても止まらない`);
  return problems;
}

async function setReducedMotion(page, reducedMotion) {
  await page.emulateMedia({ reducedMotion });
  await page.waitForFunction((reduce) => matchMedia("(prefers-reduced-motion: reduce)").matches === reduce, reducedMotion === "reduce");
  await nextFrames(page);
}

function historyItems(page, now) {
  const at = (minutesAgo) => new Date(now - minutesAgo * 60_000).toISOString();
  const base = { userId: page.userId, organizationId: page.organizationId, resultReference: null, summary: null, archived: false };
  return [
    { ...base, runId: "bento-pinned-old", featureId: "geki", status: "succeeded", settlementStatus: "settled", updatedAt: at(60 * 24 * 30), resultAvailable: true, title: "ピン留めした古い台本", pinned: true },
    { ...base, runId: "bento-new-1", featureId: "mail", status: "succeeded", settlementStatus: "settled", updatedAt: at(5), resultAvailable: true, title: "遠足の持ち物についての返信", pinned: false },
    { ...base, runId: "bento-new-2", featureId: "youroku", status: "streaming", settlementStatus: "not_started", updatedAt: at(10), resultAvailable: false, title: null, pinned: false },
    { ...base, runId: "bento-new-3", featureId: "nurie", status: "failed", settlementStatus: "not_started", updatedAt: at(15), resultAvailable: false, title: null, pinned: false },
  ];
}

export default async function homeBento({ page, step, login, logout, signedInHome, seed, expect }) {
  await setReducedMotion(page, "no-preference");
  const owner = await seed({ verified: true, garden: GARDEN, role: "owner", name: "検証 ベントー" });
  expect(await login(owner) === 200, "ログインに失敗した");
  await signedInHome();
  await page.goto("/");
  await page.getByRole("heading", { name: /おかえりなさい。/u }).waitFor();
  await page.getByRole("button", { name: "指導要録をお気に入り" }).and(page.locator('[aria-disabled="false"]')).waitFor();

  const initial = await cardNames(page);
  expect(await leadName(page) === initial[0], `お気に入りがないときは、いつもの並びの先頭が大きいカード: ${await leadName(page)}`);
  const recent = page.getByRole("region", { name: "最近のAI結果" });
  await recent.getByText("まだAI結果がありません").waitFor();
  expect(await recent.getByRole("link", { name: "AI結果をすべて見る" }).getAttribute("href") === "/runs", "「すべて見る」は /runs へ");
  await step("home › 先頭の App を大きいカードにし、最近のAI結果（まだない）と画像の準備を横に置く", { screen: "home", fullPage: true });

  const coming = page.locator('.ai-app-card[data-available="false"]');
  expect(await coming.count() > 0, "準備中の App のカードに data-available=false が付くはず");
  expect(await coming.first().getByRole("button", { name: "準備中" }).isDisabled(), "準備中のボタンは押せない");
  const outline = await coming.first().evaluate((card) => getComputedStyle(card).outlineStyle);
  expect(outline === "dashed", `準備中のカードは破線の枠で開けるカードと見分けられるはず: ${outline}`);

  const toYouroku = await trackCell(page, "youroku", async () => {
    await page.getByRole("button", { name: "指導要録をお気に入り" }).click();
    await page.getByRole("button", { name: "指導要録をお気に入り", pressed: true }).waitFor();
  });
  expect(await leadName(page) === "指導要録", `お気に入りの1位が大きいカードになるはず: ${await leadName(page)}`);
  const slide = slideProblems(toYouroku, { slides: true });
  expect(slide.length === 0, `home › お気に入りで先頭へ: ${slide.join(" / ")}`);
  await step(`home › 「指導要録をお気に入り」→ 指導要録が大きいカードへ ${SLIDE_MS}ms で滑る（動いたフレーム ${toYouroku.filter((frame) => frame.moved).length}）`, { screen: "home", fullPage: false });

  await page.getByRole("button", { name: "劇脚本メーカーをお気に入り" }).click();
  await page.getByRole("button", { name: "劇脚本メーカーを前へ移動" }).and(page.locator('[aria-disabled="false"]')).waitFor();
  const toGeki = await trackCell(page, "geki", async () => {
    await page.getByRole("button", { name: "劇脚本メーカーを前へ移動" }).click();
    await page.getByRole("button", { name: "指導要録を前へ移動" }).and(page.locator('[aria-disabled="false"]')).waitFor();
  });
  expect(await leadName(page) === "劇脚本メーカー", `並べ替えた1位が大きいカードになるはず: ${await leadName(page)}`);
  const swap = slideProblems(toGeki, { slides: true });
  expect(swap.length === 0, `home › 前へ移動: ${swap.join(" / ")}`);
  await step("home › 「劇脚本メーカーを前へ移動」→ 劇脚本メーカーが大きいカード", { screen: "home", fullPage: false });

  await page.reload();
  await page.getByRole("heading", { name: /おかえりなさい。/u }).waitFor();
  await startTracking(page, ".ai-app-grid__cell");
  const reloaded = await finishTracking(page);
  await page.getByRole("button", { name: "指導要録を前へ移動" }).and(page.locator('[aria-disabled="false"]')).waitFor();
  await startTracking(page, ".ai-app-grid__cell");
  const afterLoad = await finishTracking(page);
  expect(await leadName(page) === "劇脚本メーカー", `再読み込み後もお気に入りの1位が大きいカード: ${await leadName(page)}`);
  const still = slideProblems([...reloaded, ...afterLoad], { slides: false });
  expect(still.length === 0, `home › お気に入りの読み込み完了では滑らせない: ${still.join(" / ")}`);

  await setReducedMotion(page, "reduce");
  const reduced = await trackCell(page, "youroku", async () => {
    await page.getByRole("button", { name: "指導要録を前へ移動" }).click();
    await page.getByRole("button", { name: "劇脚本メーカーを前へ移動" }).and(page.locator('[aria-disabled="false"]')).waitFor();
  });
  expect(await leadName(page) === "指導要録", `reduced-motion でも1位が大きいカード: ${await leadName(page)}`);
  const reducedProblems = slideProblems(reduced, { slides: false });
  expect(reducedProblems.length === 0, `home › reduced-motion: ${reducedProblems.join(" / ")}`);
  await setReducedMotion(page, "no-preference");
  const resumed = await trackCell(page, "geki", async () => {
    await page.getByRole("button", { name: "劇脚本メーカーを前へ移動" }).click();
    await page.getByRole("button", { name: "指導要録を前へ移動" }).and(page.locator('[aria-disabled="false"]')).waitFor();
  });
  const resumedProblems = slideProblems(resumed, { slides: true });
  expect(resumedProblems.length === 0, `home › reduced-motion を戻したら再び滑る: ${resumedProblems.join(" / ")}`);

  await page.route("**/api/v1/user-preferences/home-apps", (route) =>
    route.request().method() === "PUT" ? route.fulfill({ status: 503, json: { code: "PREFERENCES_UNAVAILABLE", message: "x" } }) : route.fallback());
  await page.getByRole("button", { name: "指導要録を前へ移動" }).click();
  const saveFailed = page.locator('.home-favorites__status[data-tone="error"]');
  await saveFailed.getByText("お気に入りを保存できませんでした。もう一度お試しください。").waitFor();
  expect(await leadName(page) === "劇脚本メーカー", "保存に失敗したら大きいカードも元に戻る");
  await step("home › お気に入りの保存の失敗（PUT 503）→ 赤い面で知らせ、大きいカードは元のまま", { screen: "home", fullPage: false });
  await page.unroute("**/api/v1/user-preferences/home-apps");

  const now = Date.now();
  await page.route(AI_RUNS, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, items: historyItems(body, now), nextCursor: null } });
  });
  await page.reload();
  const rows = recent.getByRole("listitem");
  await rows.first().waitFor();
  const titles = await recent.locator(".home-recent__body strong").allInnerTexts();
  expect(titles.join("、") === "遠足の持ち物についての返信、指導要録、ぬりえ", `ピン留めより新しい順に3件: ${titles.join("、")}`);
  expect(await rows.nth(1).locator(".chip").innerText() === "生成中" && await rows.nth(2).locator('.chip[data-tone="error"]').innerText() === "失敗", "札は一覧と同じ文言と色");
  const detail = await rows.first().getByRole("link").getAttribute("href");
  expect(detail?.startsWith("/runs/bento-new-1?organizationId="), `行から結果の詳細へ: ${detail}`);
  await step("home › 最近のAI結果（ai-runs を差し替え：ピン留めした古い1件と新しい3件）→ 新しい順に3件", { screen: "home", fullPage: true });
  await page.unroute(AI_RUNS);

  await page.route("**/api/v1/features", (route) => route.fulfill({ status: 503, json: { code: "UNAVAILABLE", message: "x" } }));
  await page.route(AI_RUNS, (route) => route.fulfill({ status: 503, json: { code: "UNAVAILABLE", message: "x" } }));
  await page.reload();
  const failedNotice = page.locator('.home-hero__note[data-tone="error"]');
  await failedNotice.getByRole("button", { name: "もう一度確認する" }).waitFor();
  await recent.getByRole("alert").getByText("AI結果に接続できません").waitFor();
  await step("home › 状態の確認失敗（features 503）と最近のAI結果の取得失敗（ai-runs 503）", { screen: "home", fullPage: true });
  await page.unroute(AI_RUNS);
  await recent.getByRole("button", { name: "もう一度取得する" }).click();
  await recent.getByText("まだAI結果がありません").waitFor();
  await page.unroute("**/api/v1/features");

  await page.route(AI_RUNS, (route) => route.fulfill({ status: 403, json: { code: "FORBIDDEN", message: "x" } }));
  await page.reload();
  await recent.getByRole("alert").getByText("この園のAI結果を表示できません").waitFor();
  expect(await recent.getByRole("button", { name: "もう一度取得する" }).count() === 0, "やり直しても直らない 403 ではやり直しを出さない");
  await page.unroute(AI_RUNS);

  await logout();
  const gardenless = await seed({ verified: true, name: "検証 園なし" });
  expect(await login(gardenless) === 200, "園のない利用者のログインに失敗した");
  await signedInHome();
  await page.goto("/");
  await page.getByText("現在所属している園はありません。招待を確認してください。").waitFor();
  expect(await recent.count() === 0, "園がないときは最近のAI結果を出さない");
  await step("home › 園なし → 所属する園の案内と告知を新しい面で出す", { screen: "home", fullPage: true });
}
