import { letTimePassAfter, recordFramesFromLoad } from "./support/frame-watch.mjs";
import { openAsNewLaunch } from "./support/launch-intro.mjs";

export const feature = "home-shell";
export const screens = ["home", "login"];
export const initialSessionStorage = Object.freeze({});

const SIGNED_IN_KEY = "minori:signed-in";
const ORCHARD_MS = 4400;
const ORCHARD_EARLY_MS = 100;
const ORCHARD_LATE_MS = 3000;
const BRIEF_MIN_MS = 700;
const BRIEF_MAX_MS = 2500;
const SKIP_MAX_MS = 900;
const NIGHT_LUMA_MAX = 60;
const FLYING_MS = 2000;
const HOLD_MS = 350;
const LATE_TAP_MS = 300;
const RATIO_TOLERANCE = 0.01;
const DRAW_LIMIT_MS = 3000;

function createIntroProbe() {
  const record = { framesBeforeIntro: [], phases: [], shownMs: 0 };
  let phase = null;
  return {
    record,
    read: (now) => {
      const overlay = document.querySelector(".launch-intro");
      if (overlay === null && phase === null) {
        const host = document.querySelector(".launch-intro-host");
        record.framesBeforeIntro.push(host !== null && host.textContent.trim().length > 0);
      }
      const next = overlay?.dataset.phase ?? (phase === null ? null : "closed");
      if (next !== phase) {
        const style = overlay === null ? null : getComputedStyle(overlay);
        record.phases.push({ phase: next, at: now, animationName: style?.animationName ?? null, animationDuration: style?.animationDuration ?? null });
        phase = next;
      }
      if (phase !== null) record.shownMs = now - record.phases[0].at;
      return { ended: phase === "closed" };
    },
  };
}

async function homeFlashes(page) {
  return page.evaluate(() => window.driveFrameRecord.framesBeforeIntro.filter(Boolean).length);
}

async function recordedPhases(page) {
  return page.evaluate(() => window.driveFrameRecord.phases);
}

async function overlayState(page) {
  return page.locator(".launch-intro").evaluate((element) => {
    const bloom = element.querySelector(".launch-intro__bloom");
    const style = getComputedStyle(element);
    return {
      kind: element.dataset.kind,
      phase: element.dataset.phase,
      animationName: style.animationName,
      animationDuration: style.animationDuration,
      canvases: element.querySelectorAll("canvas").length,
      bloomDisplay: bloom ? getComputedStyle(bloom).display : null,
      hostInert: document.querySelector(".launch-intro-host")?.inert ?? null,
      activeLabel: document.activeElement === document.body ? "body" : document.activeElement?.getAttribute("aria-label") ?? null,
    };
  });
}

async function canvasState(page) {
  return page.locator(".launch-intro__orchard").evaluate((canvas) => {
    const [red, green, blue, alpha] = canvas.getContext("2d").getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height * 0.04), 1, 1).data;
    return { width: canvas.width, height: canvas.height, clientWidth: canvas.clientWidth, clientHeight: canvas.clientHeight, topLuma: Math.round(0.299 * red + 0.587 * green + 0.114 * blue), topAlpha: alpha };
  });
}

async function whilePressed(page, locator) {
  const read = () => locator.evaluate((element) => ({ active: element.matches(":active"), background: getComputedStyle(element).backgroundColor, transform: getComputedStyle(element).transform }));
  const rest = await read();
  const box = await locator.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  return { rest, pressed: await read() };
}

async function drawnNight(page) {
  await page.waitForFunction(({ width, tolerance }) => {
    const canvas = document.querySelector(".launch-intro__orchard");
    if (canvas === null || canvas.clientWidth !== width || Math.abs(canvas.width / canvas.height - canvas.clientWidth / canvas.clientHeight) >= tolerance) return false;
    return canvas.getContext("2d").getImageData(Math.floor(canvas.width / 2), Math.floor(canvas.height * 0.04), 1, 1).data[3] === 255;
  }, { width: page.viewportSize().width, tolerance: RATIO_TOLERANCE }, { timeout: DRAW_LIMIT_MS }).catch(() => undefined);
  return canvasState(page);
}

async function holdTouch(page, { x, y }) {
  const session = await page.context().newCDPSession(page);
  await letTimePassAfter(page, HOLD_MS, () => session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] }));
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await session.detach();
}

export default async function launchIntro({ page, step, expect, seed, login, signedInHome, logout }) {
  const dialog = page.getByRole("dialog", { name: "minori をはじめる" });
  const skipButton = dialog.getByRole("button", { name: "スキップ" });
  const openOrchard = async () => {
    await openAsNewLaunch(page, "/");
    await dialog.waitFor();
    const state = await overlayState(page);
    expect(state.kind === "orchard" && state.phase === "playing", `ログイン前の起動で5つの実の演出が出ない: ${JSON.stringify(state)}`);
  };
  const expectQuickClose = async (action) => {
    await dialog.waitFor({ state: "detached", timeout: SKIP_MAX_MS });
    const phases = await recordedPhases(page);
    const fading = phases.find(({ phase }) => phase === "fading");
    expect(fading?.animationName === "launch-intro-leave" && fading.animationDuration === "0.2s", `${action}で 200ms のフェードにならない: ${JSON.stringify(phases)}`);
  };

  await recordFramesFromLoad(page, createIntroProbe);
  await page.goto("/");
  await dialog.waitFor();
  const first = await overlayState(page);
  expect(first.kind === "orchard" && first.phase === "playing", `ログイン前の起動で5つの実の演出が出ない: ${JSON.stringify(first)}`);
  expect(await homeFlashes(page) === 0, "演出の前にホームが見えた");
  expect(first.hostInert === true, "演出中に下の画面が inert でない");
  expect(first.activeLabel === "minori をはじめる", `最初のフォーカスが演出の枠にない: ${first.activeLabel}`);
  const reachedBehind = await page.locator(".launch-intro-host").locator("a[href], button").first().evaluate((element) => {
    element.focus();
    return document.activeElement === element;
  });
  expect(reachedBehind === false, "演出の後ろのリンクにフォーカスが届いた");
  await skipButton.waitFor();
  const night = await drawnNight(page);
  expect(night.clientWidth === page.viewportSize().width, `夜の景色が画面の端まで届かない: ${JSON.stringify(night)}`);
  expect(night.topAlpha === 255 && night.topLuma <= NIGHT_LUMA_MAX, `夜の景色が描かれていない: ${JSON.stringify(night)}`);
  await step("home › ログイン前の起動 → 夜の果樹園と「スキップ」", { screen: "home", fullPage: false });
  await page.waitForFunction((flyingMs) => window.driveFrameRecord.shownMs >= flyingMs, FLYING_MS);
  expect((await overlayState(page)).phase === "playing", "実が集まる途中で演出が終わった");
  await step("home › 5つの実が飛んで集まる途中", { screen: "home", fullPage: false });
  await dialog.waitFor({ state: "detached", timeout: ORCHARD_MS + ORCHARD_LATE_MS });
  const phases = await recordedPhases(page);
  const [playing, leaving, closed] = phases;
  expect(phases.map(({ phase }) => phase).join(" ") === "playing leaving closed", `最後まで流れて閉じない: ${JSON.stringify(phases)}`);
  const playedMs = Math.round(leaving.at - playing.at);
  expect(playedMs >= ORCHARD_MS - ORCHARD_EARLY_MS && playedMs <= ORCHARD_MS + ORCHARD_LATE_MS, `演出の長さが約4.4秒でない: ${playedMs}ms`);
  expect(leaving.animationName === "launch-intro-leave" && leaving.animationDuration === "0.25s", `終わりが 250ms のフェードでない: ${JSON.stringify(leaving)}`);
  expect(await page.locator(".launch-intro-host").evaluate((element) => element.inert) === false, "演出のあと下の画面が inert のまま");
  await step(`home › 操作なしで ${playedMs}ms 流れ、${Math.round(closed.at - leaving.at)}ms で消えてホームが操作できる`, { screen: "home", fullPage: false });

  await page.reload();
  await page.waitForLoadState("networkidle");
  expect(await dialog.count() === 0, "同じ起動の中の再読み込みで演出が出た");
  await step("home › 同じ起動の中で再読み込み → 演出は出ない", { screen: "home", fullPage: false });

  await openOrchard();
  const behindSkip = await drawnNight(page);
  expect(behindSkip.topAlpha === 255, `「スキップ」の後ろに夜の景色が描かれていない: ${JSON.stringify(behindSkip)}`);
  const { rest, pressed } = await whilePressed(page, skipButton);
  await page.mouse.up();
  expect(rest.background !== "rgba(0, 0, 0, 0)", "夜の景色の上の「スキップ」に地の色がない");
  expect(pressed.active && pressed.background === rest.background && pressed.transform === "none", `押している間の「スキップ」に全体の button の色か縮みが付いた: ${JSON.stringify(pressed)}`);
  await expectQuickClose("ボタン「スキップ」");
  await step("home › ログイン前はもう一度起動しても演出が出て、「スキップ」で 200ms のフェードで閉じる", { screen: "home", fullPage: false });

  await openOrchard();
  await page.keyboard.press("Escape");
  await expectQuickClose("Escape ");
  await step("home › Escape → 閉じる", { screen: "home", fullPage: false });

  await openOrchard();
  const size = page.viewportSize();
  await page.mouse.click(size.width / 2, size.height * 0.75);
  await expectQuickClose("画面のタップ");
  await step("home › 画面のどこかをタップ → 閉じる", { screen: "home", fullPage: false });

  await openOrchard();
  await skipButton.focus();
  await page.keyboard.press("Enter");
  await expectQuickClose("「スキップ」の Enter ");
  await step("home › 「スキップ」にフォーカスして Enter → 閉じる", { screen: "home", fullPage: false });

  await openOrchard();
  const behind = await page.locator(".launch-intro-host").getByRole("link", { name: "ログイン", exact: true, includeHidden: true }).boundingBox();
  await holdTouch(page, { x: behind.x + behind.width / 2, y: behind.y + behind.height / 2 });
  await letTimePassAfter(page, LATE_TAP_MS, () => expectQuickClose("長めのタップ"));
  expect(new URL(page.url()).pathname === "/", `演出を飛ばしたタップが下の「ログイン」まで届いた: ${page.url()}`);
  await step(`home › 「ログイン」がある位置を${HOLD_MS}ms 触れて離す → 演出だけが閉じ、ログインへ移らない`, { screen: "home", fullPage: false });

  await openOrchard();
  await page.setViewportSize({ width: size.height, height: size.width });
  const rotated = await drawnNight(page);
  expect(rotated.clientWidth === size.height && Math.abs(rotated.width / rotated.height - size.height / size.width) < RATIO_TOLERANCE && rotated.topAlpha === 255, `画面を回したあと演出が描き直されない: ${JSON.stringify(rotated)}`);
  await step("home › 演出の途中で画面を回す → 新しい向きで描き直す", { screen: "home", fullPage: false });
  await page.setViewportSize(size);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached", timeout: SKIP_MAX_MS });

  await page.emulateMedia({ reducedMotion: "reduce" });
  await openAsNewLaunch(page, "/");
  await dialog.waitFor();
  const reduced = await overlayState(page);
  expect(reduced.canvases === 0 && reduced.bloomDisplay === "none", `視差効果を減らす設定でマーク以外が出た: ${JSON.stringify(reduced)}`);
  expect(reduced.animationName === "launch-intro-leave" && reduced.animationDuration === "0.2s", `視差効果を減らす設定が 200ms の切り替えでない: ${JSON.stringify(reduced)}`);
  await step("home › 視差効果を減らす設定 → 動かないマークだけを出して 200ms で切り替える", { screen: "home", fullPage: false });
  await dialog.waitFor({ state: "detached", timeout: BRIEF_MAX_MS });
  await page.emulateMedia({ reducedMotion: "no-preference" });

  await openAsNewLaunch(page, "/login");
  await page.getByRole("button", { name: "ログイン", exact: true }).waitFor();
  expect(await dialog.count() === 0, "ホーム以外の URL で起動しても演出が出た");
  await step("login › ホーム以外の URL で起動 → 演出は出ない", { screen: "login" });

  const user = await seed({ verified: true, name: "検証 起動演出" });
  expect(await login(user) === 200, "ログインに失敗した");
  await signedInHome();
  await openAsNewLaunch(page, "/");
  await dialog.waitFor();
  const openedAt = Date.now();
  const brief = await overlayState(page);
  expect(brief.kind === "brief" && brief.canvases === 0, `ログイン中の起動で短い演出にならない: ${JSON.stringify(brief)}`);
  expect(brief.activeLabel === "body", `操作なしで閉じる短い演出がフォーカスを奪っている: ${brief.activeLabel}`);
  await dialog.waitFor({ state: "detached", timeout: BRIEF_MAX_MS });
  const briefMs = Date.now() - openedAt;
  expect(briefMs >= BRIEF_MIN_MS, `ログイン中の演出が短すぎる: ${briefMs}ms`);
  await step(`home › ログイン中の起動は約1秒の短い演出（${briefMs}ms で閉じる）`, { screen: "home", fullPage: false });

  await openAsNewLaunch(page, "/");
  await skipButton.click();
  await expectQuickClose("短い演出の「スキップ」");

  await logout();
  expect(await page.evaluate((key) => window.localStorage.getItem(key), SIGNED_IN_KEY) === null, "ログアウトしてもログイン中の印が残っている");
  await openOrchard();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached", timeout: SKIP_MAX_MS });
  await step("home › ログアウトした次の起動 → また5つの実の演出が出る", { screen: "home", fullPage: false });
}
