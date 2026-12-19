import { readFile } from "node:fs/promises";

import { settleMotion } from "./support/motion.mjs";

export const feature = "home-shell";
export const screens = ["home", "mail", "runs"];

const GARDEN = "検証ひなた園";
const MOTION_CSS = await readFile(new URL("../../../../apps/client/app/motion.css", import.meta.url), "utf8");
const token = (name) => `${Number.parseFloat(MOTION_CSS.match(new RegExp(`${name}:\\s*([\\d.]+)ms`, "u"))[1]) / 1000}s`;
const BASE = token("--motion-base");
const SLOW = token("--motion-slow");
const CLOSE = token("--motion-close");
const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";
const CARD_LINK = ".ai-app-card--mail .ai-app-card__action";
const MAIL_FIELD = "受信したメール";
const TYPED = "あした";
const WATCH_LIMIT_MS = 2_000;
const QUIET_MS = 300;
const INPUT_DELAY_SLACK_MS = 50;
const NOTICE_HOLD_MS = 4_000;
const NOTICE_SLACK_MS = 1_500;

function watchTransitions(page) {
  return page.evaluate(({ limitMs, quietMs }) => {
    const seen = { animations: {}, shift: null, kind: null, source: null, done: false, clickDuringTransition: null };
    window.__screenTransition = seen;
    const start = performance.now();
    let last = null;
    const sample = (now) => {
      const running = document.getAnimations().filter((animation) => String(animation.effect?.pseudoElement ?? "").startsWith("::view-transition"));
      if (running.length > 0) {
        last = now;
        if (seen.shift === null) {
          seen.shift = getComputedStyle(document.documentElement).getPropertyValue("--screen-shift").trim();
          seen.kind = document.documentElement.dataset.screenTransition ?? null;
          seen.source = document.documentElement.dataset.screenSource ?? null;
        }
        for (const animation of running) {
          const timing = animation.effect.getComputedTiming();
          seen.animations[`${animation.effect.pseudoElement} ${animation.animationName ?? ""}`] = { duration: timing.duration, easing: animation.effect.getKeyframes()[0]?.easing ?? null };
        }
      }
      if ((last !== null && now - last > quietMs) || now - start > limitMs) {
        seen.done = true;
        return;
      }
      requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
  }, { limitMs: WATCH_LIMIT_MS, quietMs: QUIET_MS });
}

async function transitionSeen(page) {
  await page.waitForFunction(() => window.__screenTransition?.done === true, null, { timeout: WATCH_LIMIT_MS + 1_000 });
  return page.evaluate(() => window.__screenTransition);
}

function pseudo(seen, name) {
  return Object.entries(seen.animations).filter(([key]) => key.startsWith(`${name} `)).map(([key, value]) => ({ key, ...value }));
}

async function openHome(page) {
  await page.goto("/");
  await page.locator(CARD_LINK).waitFor();
  await settleMotion(page);
}

async function typeRightAfterOpening(page) {
  await openHome(page);
  await page.evaluate(() => {
    const times = { enter: null, input: null };
    window.__typing = times;
    document.addEventListener("keydown", (event) => { if (event.key === "Enter") times.enter ??= performance.now(); }, { capture: true });
    document.addEventListener("input", () => { times.input ??= performance.now(); }, { capture: true });
  });
  await page.locator(CARD_LINK).focus();
  await page.keyboard.press("Enter");
  const field = page.getByLabel(MAIL_FIELD);
  await field.focus();
  await page.keyboard.type(TYPED);
  const value = await field.inputValue();
  const times = await page.evaluate(() => window.__typing);
  return { value, elapsed: times.input - times.enter };
}

export default async function screenTransition({ page, step, login, signedInHome, seed, expect }) {
  const owner = await seed({ verified: true, garden: GARDEN, role: "owner" });
  expect(await login(owner) === 200, "園の owner のログインに失敗した");
  await signedInHome();

  const supported = await page.evaluate(() => typeof document.startViewTransition === "function");
  expect(supported, "この Chromium は View Transitions API を持たない");

  await openHome(page);
  await watchTransitions(page);
  await page.locator(CARD_LINK).click();
  await page.waitForURL((url) => url.pathname === "/ai/mail");
  await page.getByRole("heading", { level: 1, name: "メール返信を整える", exact: true }).waitFor();
  const opening = await transitionSeen(page);
  const hero = pseudo(opening, "::view-transition-group(compose-hero)");
  const heroOld = pseudo(opening, "::view-transition-old(compose-hero)");
  const heroNew = pseudo(opening, "::view-transition-new(compose-hero)");
  const rootOld = pseudo(opening, "::view-transition-old(root)");
  const rootNew = pseudo(opening, "::view-transition-new(root)");
  expect(opening.kind === "open-app" && opening.source === "mail", `カードから開いた印が違う: ${opening.kind} / ${opening.source}`);
  expect(hero.length === 1 && heroOld.length > 0 && heroNew.length > 0, `押したカードと見出しが同じ名前でつながらない: ${JSON.stringify(opening.animations)}`);
  expect(hero[0].duration === Number.parseFloat(SLOW) * 1000 && hero[0].easing === EASE_OUT, `カードから見出しへのつなぎは ${SLOW} の ease-out のはず: ${JSON.stringify(hero[0])}`);
  expect(rootOld.some(({ key }) => key.endsWith("motion-screen-leave")) && rootNew.some(({ key }) => key.endsWith("motion-screen-enter")), `本文の入れ替えの動きがない: ${JSON.stringify(opening.animations)}`);
  expect([...rootOld, ...rootNew].every(({ duration, easing }) => duration === Number.parseFloat(BASE) * 1000 && easing === EASE_OUT), `本文の入れ替えは ${BASE} の ease-out のはず: ${JSON.stringify([...rootOld, ...rootNew])}`);
  expect(opening.shift === "1.25rem", `進むときは右から入るはず: ${opening.shift}`);
  const fixedBars = ["app-masthead", "app-topbar", "bottom-navigation"].filter((name) => pseudo(opening, `::view-transition-group(${name})`).length > 0);
  expect(fixedBars.length > 0, `上下の帯が本文と一緒に滑る: ${JSON.stringify(Object.keys(opening.animations))}`);
  await step(`home › メール返信のカード「入力画面を開く」→ カードが見出しへつながる（${SLOW}）、本文は ${BASE} で右から入る`, { screen: "mail", fullPage: false });

  await watchTransitions(page);
  await page.getByRole("link", { name: "← ホームへ戻る", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await page.locator(CARD_LINK).waitFor();
  const back = await transitionSeen(page);
  expect(back.kind === "back" && back.shift === "-1.25rem", `戻るときは逆向きのはず: ${back.kind} / ${back.shift}`);
  expect(pseudo(back, "::view-transition-new(root)").some(({ key }) => key.endsWith("motion-screen-enter")), `戻るときの本文の入れ替えがない: ${JSON.stringify(back.animations)}`);
  expect(pseudo(back, "::view-transition-group(compose-hero)").length === 0, "戻るときに見出しとカードをつなげている");
  await step(`mail › リンク「← ホームへ戻る」→ 本文が逆向き（左から）に ${BASE} で入る`, { screen: "home", fullPage: false });

  await openHome(page);
  await watchTransitions(page);
  await page.locator(CARD_LINK).click();
  const backLink = page.getByRole("link", { name: "← ホームへ戻る", exact: true });
  await backLink.click();
  const clickedDuring = await page.evaluate(() => Object.keys(window.__screenTransition.animations).length > 0 && !window.__screenTransition.done);
  await page.waitForURL((url) => url.pathname === "/");
  await page.locator(CARD_LINK).waitFor();
  await transitionSeen(page);
  expect(clickedDuring, "遷移の途中で押せたかを確かめられなかった（遷移が速すぎた）");
  await step("home › カードを開いてすぐ「← ホームへ戻る」を押す → 遷移の途中でも押した操作が届いてホームへ戻る", { screen: "home", fullPage: false });

  const animated = await typeRightAfterOpening(page);
  expect(animated.value === TYPED, `遷移の途中で打った文字が欠けた: ${animated.value}`);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openHome(page);
  await watchTransitions(page);
  await page.locator(CARD_LINK).click();
  await page.waitForURL((url) => url.pathname === "/ai/mail");
  await page.getByLabel(MAIL_FIELD).waitFor();
  const reduced = await transitionSeen(page);
  expect(Object.keys(reduced.animations).length === 0, `reduce でも画面のつなぎが動いた: ${JSON.stringify(reduced.animations)}`);
  const still = await typeRightAfterOpening(page);
  expect(still.value === TYPED, `reduce で打った文字が欠けた: ${still.value}`);
  expect(animated.elapsed <= still.elapsed + INPUT_DELAY_SLACK_MS, `遷移があると Enter から最初の文字まで ${animated.elapsed.toFixed(0)}ms、ないと ${still.elapsed.toFixed(0)}ms で、${INPUT_DELAY_SLACK_MS}ms を超えて遅れた`);
  await step(`mail › キーボードで Enter → すぐ「${MAIL_FIELD}」に入力：遷移あり ${animated.elapsed.toFixed(0)}ms・reduce（遷移なし）${still.elapsed.toFixed(0)}ms で最初の文字が入る`, { screen: "mail", fullPage: false });
  await page.emulateMedia({ reducedMotion: null });

  await page.goto("/runs");
  const history = page.getByRole("region", { name: "自分の履歴を書き出す" });
  await history.waitFor();
  for (const round of [1, 2]) {
    const pending = page.waitForEvent("download");
    await history.getByRole("button", { name: "書き出す", exact: true }).click();
    const file = await pending;
    const notice = history.locator(".passing-status");
    await notice.waitFor();
    const look = await notice.evaluate((element) => {
      const style = getComputedStyle(element);
      return { name: style.animationName, duration: style.animationDuration, delay: style.animationDelay, text: element.textContent };
    });
    expect(look.text === `${file.suggestedFilename()} のダウンロードを始めました。`, `お知らせの文言が違う: ${look.text}`);
    expect(look.name === "motion-drop, motion-fade-out" && look.duration === `${BASE}, ${CLOSE}` && look.delay === `0s, ${NOTICE_HOLD_MS / 1000}s`, `お知らせは上から入り ${NOTICE_HOLD_MS / 1000} 秒後に消えるはず: ${JSON.stringify(look)}`);
    const NOTICE = ".export-panel__message .passing-status";
    await page.waitForFunction((selector) => Number(getComputedStyle(document.querySelector(selector)).opacity) === 1, NOTICE, { timeout: 1_000 });
    const startedAt = Date.now();
    await page.waitForFunction((selector) => Number(getComputedStyle(document.querySelector(selector)).opacity) === 0, NOTICE, { timeout: NOTICE_HOLD_MS + NOTICE_SLACK_MS });
    const goneAfter = Date.now() - startedAt;
    expect(goneAfter >= NOTICE_HOLD_MS - NOTICE_SLACK_MS, `お知らせが ${goneAfter}ms で早く消えた`);
    await step(`runs › ボタン「書き出す」${round} 回目 → 「ダウンロードを始めました」が上から入り、約 ${(goneAfter / 1000).toFixed(1)} 秒で消える（文言は読み上げ用に残る）`, { screen: "runs", fullPage: false });
  }
}
