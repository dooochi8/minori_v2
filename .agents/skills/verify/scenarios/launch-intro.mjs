export const feature = "home-shell";
export const screens = ["home", "login"];
export const initialSessionStorage = Object.freeze({});

const SEEN_KEY = "minori:launch-intro-seen";
const SESSION_KEY = "minori:launch-intro-session";
const RETURNING_MIN_MS = 700;
const RETURNING_MAX_MS = 2500;
const SKIP_MAX_MS = 900;

async function newLaunch(page, { forgetSeen = false } = {}) {
  await page.evaluate(([sessionKey, seenKey, forget]) => {
    window.sessionStorage.removeItem(sessionKey);
    if (forget) window.localStorage.removeItem(seenKey);
  }, [SESSION_KEY, SEEN_KEY, forgetSeen]);
  await page.reload();
}

function recordFramesBeforeIntro() {
  const frames = [];
  window.__launchIntroFrames = frames;
  const started = performance.now();
  const sample = () => {
    const host = document.querySelector(".launch-intro-host");
    const overlay = document.querySelector(".launch-intro");
    frames.push({ hostText: host ? host.textContent.trim().length > 0 : false, overlay: overlay !== null });
    if (overlay === null && performance.now() - started < 4000) requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
}

async function framesShowingHomeBeforeIntro(page) {
  return page.evaluate(() => (window.__launchIntroFrames ?? []).filter((frame) => frame.hostText && !frame.overlay).length);
}

async function watchPhases(page) {
  await page.locator(".launch-intro").evaluate((element) => {
    const record = [];
    window.__launchIntroPhases = record;
    const capture = () => {
      const mark = element.querySelector(".launch-intro__mark");
      record.push({
        phase: element.dataset.phase,
        markTransform: mark ? getComputedStyle(mark).transform : null,
        animationName: getComputedStyle(element).animationName,
        animationDuration: getComputedStyle(element).animationDuration,
      });
    };
    capture();
    new MutationObserver(capture).observe(element, { attributes: true, subtree: true, attributeFilter: ["data-phase", "style"] });
  });
}

async function recordedPhases(page) {
  return page.evaluate(() => window.__launchIntroPhases ?? []);
}

async function backgroundWhilePressed(page, locator) {
  const box = await locator.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  const pressed = await locator.evaluate((element) => ({ active: element.matches(":active"), background: getComputedStyle(element).backgroundColor, transform: getComputedStyle(element).transform }));
  return pressed;
}

async function overlayState(page) {
  return page.locator(".launch-intro").evaluate((element) => {
    const mark = element.querySelector(".launch-intro__mark");
    const bloom = element.querySelector(".launch-intro__bloom");
    const style = getComputedStyle(element);
    return {
      kind: element.dataset.kind,
      phase: element.dataset.phase,
      animationName: style.animationName,
      animationDuration: style.animationDuration,
      markTransform: mark ? getComputedStyle(mark).transform : null,
      bloomDisplay: bloom ? getComputedStyle(bloom).display : null,
      markAnimation: element.querySelector(".launch-mark") ? getComputedStyle(element.querySelector(".launch-mark")).animationName : null,
      hostInert: document.querySelector(".launch-intro-host")?.inert ?? null,
      activeLabel: document.activeElement === document.body ? "body" : document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent ?? null,
    };
  });
}

async function stageCenter(page) {
  const box = await page.locator(".launch-intro__mark").boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function drag(page, distance, steps, { delayMs = 0 } = {}) {
  const center = await stageCenter(page);
  await page.mouse.move(center.x, center.y);
  await page.mouse.down();
  for (let index = 1; index <= steps; index += 1) {
    await page.mouse.move(center.x, center.y - (distance * index) / steps);
    if (delayMs > 0) await page.waitForTimeout(delayMs);
  }
  await page.mouse.up();
}

async function seenValue(page) {
  return page.evaluate((key) => window.localStorage.getItem(key), SEEN_KEY);
}

export default async function launchIntro({ page, step, expect }) {
  const dialog = page.getByRole("dialog", { name: "minori をはじめる" });

  await page.addInitScript(recordFramesBeforeIntro);
  await page.goto("/");
  await dialog.waitFor();
  const flashFrames = await framesShowingHomeBeforeIntro(page);
  expect(flashFrames === 0, `演出の前にホームが ${flashFrames} フレーム見えた`);
  const first = await overlayState(page);
  expect(first.kind === "first" && first.markAnimation === "launch-intro-float", `初回の起動で A が出ない: ${JSON.stringify(first)}`);
  expect(first.hostInert === true, "演出中に下の画面が inert でない");
  const reachedBehind = await page.locator(".launch-intro-host").locator("a[href], button").first().evaluate((element) => {
    element.focus();
    return document.activeElement === element;
  });
  expect(reachedBehind === false, "演出の後ろのリンクにフォーカスが届いた");
  expect(first.activeLabel === "minori をはじめる", `最初のフォーカスが演出の枠にない: ${first.activeLabel}`);
  await dialog.getByRole("button", { name: "スキップ" }).waitFor();
  expect(await seenValue(page) === null, "A を見終わる前に既読になっている");
  await step("home › 初回の起動で A（息をするマーク・「上へスワイプして、はじめる」・スキップ）", { screen: "home", fullPage: false });

  await drag(page, 60, 6, { delayMs: 40 });
  await page.waitForTimeout(600);
  const returned = await overlayState(page);
  expect(returned.phase === "resting" && returned.markTransform === "none", `短く遅いスワイプで元に戻らない: ${JSON.stringify(returned)}`);
  expect(await dialog.isVisible(), "短く遅いスワイプで演出が閉じた");
  await step("home › 60px を遅く上へ引いて離す → マークが元の位置に戻り A のまま", { screen: "home", fullPage: false });

  await watchPhases(page);
  await drag(page, 180, 3);
  await dialog.waitFor({ state: "detached" });
  const flightPhases = await recordedPhases(page);
  const flight = flightPhases.find((entry) => entry.phase === "flying");
  expect(flight !== undefined && flight.animationName === "launch-intro-leave", `速いスワイプで飛ばない: ${JSON.stringify(flightPhases)}`);
  expect(await seenValue(page) === "1", "A を終えても既読にならない");
  expect(await page.locator(".launch-intro-host").evaluate((element) => element.inert) === false, "演出のあと下の画面が inert のまま");
  await step("home › 180px を速く上へスワイプ → マークが飛んで演出が消え、ホームが操作できる", { screen: "home", fullPage: false });

  await page.reload();
  await page.waitForLoadState("networkidle");
  expect(await dialog.count() === 0, "同じ起動の中の再読み込みで演出が出た");
  await step("home › 同じ起動の中で再読み込み → 演出は出ない", { screen: "home", fullPage: false });

  await newLaunch(page);
  await dialog.waitFor();
  const openedAt = Date.now();
  const returning = await overlayState(page);
  expect(returning.kind === "returning" && returning.phase === "opening", `2回目の起動で C が出ない: ${JSON.stringify(returning)}`);
  expect(returning.activeLabel === "body", `操作なしで閉じる C がフォーカスを奪っている: ${returning.activeLabel}`);
  expect(await framesShowingHomeBeforeIntro(page) === 0, "C の前にホームが見えた");
  await page.waitForTimeout(350);
  await step("home › 2回目の起動で C（マークから光が広がる途中）", { screen: "home", fullPage: false });
  await dialog.waitFor({ state: "detached", timeout: RETURNING_MAX_MS });
  const returningMs = Date.now() - openedAt;
  expect(returningMs >= RETURNING_MIN_MS && returningMs <= RETURNING_MAX_MS, `C の長さが約1秒でない: ${returningMs}ms`);
  await step(`home › 操作なしで C が閉じる（表示から閉じたと判定するまで ${returningMs}ms）`, { screen: "home", fullPage: false });

  await newLaunch(page);
  await dialog.waitFor();
  await page.waitForTimeout(400);
  const skipAt = Date.now();
  await dialog.getByRole("button", { name: "スキップ" }).click();
  const fadingSkip = await overlayState(page);
  expect(fadingSkip.phase === "fading" && fadingSkip.animationName === "launch-intro-leave" && fadingSkip.animationDuration === "0.2s", `表示から400ms後の C のスキップが 200ms のフェードにならない: ${JSON.stringify(fadingSkip)}`);
  await dialog.waitFor({ state: "detached", timeout: SKIP_MAX_MS });
  await step(`home › 表示から400ms後に C のボタン「スキップ」→ 200ms のフェードで ${Date.now() - skipAt}ms 後に閉じる`, { screen: "home", fullPage: false });

  await newLaunch(page, { forgetSeen: true });
  await dialog.waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached", timeout: SKIP_MAX_MS });
  expect(await seenValue(page) === "1", "A を Escape で飛ばしても既読にならない");
  await step("home › A で Escape → 閉じて既読になる", { screen: "home", fullPage: false });

  await newLaunch(page, { forgetSeen: true });
  await dialog.waitFor();
  const startPressed = await backgroundWhilePressed(page, dialog.getByRole("button", { name: "はじめる" }));
  await page.mouse.up();
  expect(startPressed.active && startPressed.background === "rgba(0, 0, 0, 0)" && startPressed.transform === "none", `押している間のマークに全体の button の色か縮みが付いた: ${JSON.stringify(startPressed)}`);
  await dialog.waitFor({ state: "detached" });
  await step("home › A でマーク（ボタン「はじめる」）をタップ → 飛んで閉じる", { screen: "home", fullPage: false });

  await newLaunch(page, { forgetSeen: true });
  await dialog.waitFor();
  const skipButton = dialog.getByRole("button", { name: "スキップ" });
  const skipPressed = await backgroundWhilePressed(page, skipButton);
  await page.mouse.up();
  expect(skipPressed.active && skipPressed.background === "rgba(0, 0, 0, 0)" && skipPressed.transform === "none", `押している間の「スキップ」に全体の button の色か縮みが付いた: ${JSON.stringify(skipPressed)}`);
  await dialog.waitFor({ state: "detached", timeout: SKIP_MAX_MS });
  await step("home › A のボタン「スキップ」→ 閉じる", { screen: "home", fullPage: false });

  await page.emulateMedia({ reducedMotion: "reduce" });
  await newLaunch(page);
  await dialog.waitFor();
  const reducedReturning = await overlayState(page);
  expect(reducedReturning.animationName === "launch-intro-leave" && reducedReturning.animationDuration === "0.2s", `reduced-motion の C が 200ms の切り替えでない: ${JSON.stringify(reducedReturning)}`);
  expect(reducedReturning.bloomDisplay === "none", "reduced-motion で光の広がりが出ている");
  await step("home › reduced-motion の C は光を広げず 200ms で切り替える", { screen: "home", fullPage: false });
  await dialog.waitFor({ state: "detached", timeout: RETURNING_MAX_MS });

  await newLaunch(page, { forgetSeen: true });
  await dialog.waitFor();
  const reducedFirst = await overlayState(page);
  expect(reducedFirst.markAnimation === "none", `reduced-motion の A でマークが揺れている: ${reducedFirst.markAnimation}`);
  await watchPhases(page);
  await drag(page, 220, 3, { delayMs: 30 });
  await dialog.waitFor({ state: "detached", timeout: SKIP_MAX_MS });
  const reducedPhases = await recordedPhases(page);
  const moved = reducedPhases.filter((entry) => entry.markTransform !== "none");
  const reducedFlight = reducedPhases.find((entry) => entry.phase === "flying");
  expect(moved.length === 0, `reduced-motion の A でマークが動いた: ${JSON.stringify(moved)}`);
  expect(reducedFlight !== undefined && reducedFlight.animationDuration === "0.2s", `reduced-motion の A が 200ms で切り替わらない: ${JSON.stringify(reducedPhases)}`);
  await step("home › reduced-motion の A は引いている間も飛ぶときもマークを動かさず 200ms で切り替える", { screen: "home", fullPage: false });
  await page.emulateMedia({ reducedMotion: "no-preference" });

  await page.evaluate((key) => window.sessionStorage.removeItem(key), SESSION_KEY);
  await page.goto("/login");
  await page.getByRole("button", { name: "ログイン", exact: true }).waitFor();
  expect(await dialog.count() === 0, "ホーム以外の URL で起動しても演出が出た");
  await step("login › ホーム以外の URL で起動 → 演出は出ない", { screen: "login" });
}
