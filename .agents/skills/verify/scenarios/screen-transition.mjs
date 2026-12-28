import { motionMilliseconds, motionToken, settleMotion } from "./support/motion.mjs";

export const feature = "home-shell";
export const screens = ["home", "mail", "runs"];

const GARDEN = "検証ひなた園";
const BASE_MS = motionMilliseconds("--motion-base");
const SLOW_MS = motionMilliseconds("--motion-slow");
const CLOSE_MS = motionMilliseconds("--motion-close");
const NOTICE_HOLD_MS = motionMilliseconds("--motion-notice-hold");
const EASE_OUT = motionToken("--ease-out");
const CARD_LINK = ".ai-app-card--mail .ai-app-card__action";
const MAIL_FIELD = "受信したメール";
const TYPED = "あした";
const WATCH_LIMIT_MS = 2_000;
const QUIET_MS = 300;
const INPUT_DELAY_SLACK_MS = 50;
const TYPING_ROUNDS = 5;
const NOTICE_SLACK_MS = 1_500;
const NOTICE = ".export-panel__message .passing-status";

function watchTransitions(page) {
  return page.evaluate(({ limitMs, quietMs }) => {
    const seen = { animations: {}, direction: null, kind: null, done: false, mainAfter: null };
    window.__screenTransition = seen;
    const start = performance.now();
    let last = null;
    const sample = (now) => {
      const running = document.getAnimations().filter((animation) => String(animation.effect?.pseudoElement ?? "").startsWith("::view-transition"));
      if (running.length === 0 && last !== null) {
        const main = document.querySelector(".app-main");
        if (main) seen.mainAfter = Math.min(seen.mainAfter ?? 1, Number(getComputedStyle(main).opacity));
      }
      if (running.length > 0) {
        last = now;
        if (seen.direction === null) {
          seen.direction = getComputedStyle(document.documentElement).getPropertyValue("--screen-direction").trim();
          seen.kind = document.documentElement.dataset.screenTransition ?? null;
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
  await page.evaluate((label) => {
    const times = { enter: null, ready: null };
    window.__typing = times;
    const fieldShown = () => [...document.querySelectorAll("label")].some((node) => node.textContent.includes(label) && node.control?.isConnected);
    const observer = new MutationObserver(() => {
      if (times.enter === null || !fieldShown()) return;
      times.ready = performance.now();
      observer.disconnect();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || times.enter !== null) return;
      times.enter = performance.now();
      observer.observe(document.body, { childList: true, subtree: true });
    }, { capture: true });
  }, MAIL_FIELD);
  await page.locator(CARD_LINK).focus();
  await watchTransitions(page);
  await page.keyboard.press("Enter");
  const field = page.getByLabel(MAIL_FIELD);
  await field.focus();
  await page.keyboard.type(TYPED);
  const value = await field.inputValue();
  const times = await page.evaluate(() => window.__typing);
  const seen = await transitionSeen(page);
  return { value, elapsed: times.ready - times.enter, entered: pseudo(seen, "::view-transition-new(root)").some(({ key }) => key.endsWith("motion-screen-enter")), moving: Object.keys(seen.animations).length };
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
  expect(opening.kind === "open-app", `カードから開いた印が違う: ${opening.kind}`);
  expect(hero.length === 1 && heroOld.length > 0 && heroNew.length > 0, `押したカードと見出しが同じ名前でつながらない: ${JSON.stringify(opening.animations)}`);
  expect(hero[0].duration === SLOW_MS && hero[0].easing === EASE_OUT, `カードから見出しへのつなぎは ${SLOW_MS}ms の ease-out のはず: ${JSON.stringify(hero[0])}`);
  expect(rootOld.some(({ key }) => key.endsWith("motion-screen-leave")) && rootNew.some(({ key }) => key.endsWith("motion-screen-enter")), `本文の入れ替えの動きがない: ${JSON.stringify(opening.animations)}`);
  expect([...rootOld, ...rootNew].every(({ duration, easing }) => duration === BASE_MS && easing === EASE_OUT), `本文の入れ替えは ${BASE_MS}ms の ease-out のはず: ${JSON.stringify([...rootOld, ...rootNew])}`);
  expect(opening.direction === "1", `進むときは右から入るはず: ${opening.direction}`);
  const barPieces = ["app-masthead", "app-topbar", "bottom-navigation"].flatMap((name) => ["group", "old", "new"].flatMap((part) => pseudo(opening, `::view-transition-${part}(${name})`)));
  expect(barPieces.length > 0, `上下の帯が本文と一緒に滑る: ${JSON.stringify(Object.keys(opening.animations))}`);
  expect(barPieces.every(({ duration, easing }) => duration === BASE_MS && easing === EASE_OUT), `帯の入れ替えは ${BASE_MS}ms の ease-out のはず: ${JSON.stringify(barPieces)}`);
  expect(opening.mainAfter === 1, `遷移の後に本文がもう一度薄く出た（遷移の後 ${QUIET_MS}ms の最小の透明度 ${opening.mainAfter}）`);
  await step(`home › メール返信のカード「入力画面を開く」→ カードが見出しへつながる（${SLOW_MS}ms）、本文は ${BASE_MS}ms で右から入り、遷移の後 ${QUIET_MS}ms は透明度 1 のまま`, { screen: "mail", fullPage: false });

  await watchTransitions(page);
  await page.getByRole("link", { name: "← ホームへ戻る", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/");
  await page.locator(CARD_LINK).waitFor();
  const back = await transitionSeen(page);
  expect(back.kind === "back" && back.direction === "-1", `戻るときは逆向きのはず: ${back.kind} / ${back.direction}`);
  expect(pseudo(back, "::view-transition-new(root)").some(({ key }) => key.endsWith("motion-screen-enter")), `戻るときの本文の入れ替えがない: ${JSON.stringify(back.animations)}`);
  expect(pseudo(back, "::view-transition-group(compose-hero)").length === 0, "戻るときに見出しとカードをつなげている");
  await step(`mail › リンク「← ホームへ戻る」→ 本文が逆向き（左から）に ${BASE_MS}ms で入る`, { screen: "home", fullPage: false });

  await openHome(page);
  await page.locator(CARD_LINK).evaluate((link) => link.scrollIntoView({ block: "center" }));
  const card = await page.locator(CARD_LINK).boundingBox();
  await page.evaluate(() => {
    window.__clicks = [];
    document.addEventListener("click", (event) => {
      const during = document.getAnimations().some((animation) => String(animation.effect?.pseudoElement ?? "").startsWith("::view-transition"));
      window.__clicks.push({ during, onRoot: event.target === document.documentElement, path: location.pathname });
    }, { capture: true });
  });
  await watchTransitions(page);
  await page.mouse.click(card.x + card.width / 2, card.y + card.height / 2);
  await page.waitForFunction(() => Object.keys(window.__screenTransition.animations).length > 0, null, { timeout: 1_000 });
  await page.mouse.click(card.x + card.width / 2, card.y + card.height / 2);
  await transitionSeen(page);
  const clicks = await page.evaluate(() => window.__clicks);
  const second = clicks[1];
  expect(clicks.length === 2 && second.during, `2回目のタップを遷移の途中で押せなかった: ${JSON.stringify(clicks)}`);
  expect(second.onRoot, `遷移の途中の2回目のタップが新しい画面の部品に届いた: ${JSON.stringify(clicks)}`);
  expect(new URL(page.url()).pathname === "/ai/mail", `2回目のタップで画面が移った: ${page.url()}`);
  await step("home › カードを素早く2回押す → 2回目は遷移の途中で受け止められ、まだ見えていない作成画面の部品には届かない", { screen: "mail", fullPage: false });

  await page.emulateMedia({ reducedMotion: "reduce" });
  await openHome(page);
  await watchTransitions(page);
  await page.locator(CARD_LINK).click();
  await page.waitForURL((url) => url.pathname === "/ai/mail");
  await page.getByLabel(MAIL_FIELD).waitFor();
  const reduced = await transitionSeen(page);
  expect(Object.keys(reduced.animations).length === 0, `reduce でも画面のつなぎが動いた: ${JSON.stringify(reduced.animations)}`);
  const animated = [];
  const still = [];
  for (let round = 0; round < TYPING_ROUNDS; round += 1) {
    await page.emulateMedia({ reducedMotion: null });
    animated.push(await typeRightAfterOpening(page));
    await page.emulateMedia({ reducedMotion: "reduce" });
    still.push(await typeRightAfterOpening(page));
  }
  await page.emulateMedia({ reducedMotion: null });
  for (const typed of [...animated, ...still]) expect(typed.value === TYPED, `画面を開いた直後に打った文字が欠けた: ${typed.value}`);
  expect(animated.every((typed) => typed.entered), `遷移ありの回で本文の入れ替えが動かなかった: ${JSON.stringify(animated)}`);
  expect(still.every((typed) => typed.moving === 0), `reduce の回で画面のつなぎが動いた: ${JSON.stringify(still)}`);
  const fastest = (runs) => Math.min(...runs.map((typed) => typed.elapsed));
  const withMotion = fastest(animated);
  const withoutMotion = fastest(still);
  const listed = (runs) => runs.map((typed) => typed.elapsed.toFixed(0)).join("・");
  expect(withMotion <= withoutMotion + INPUT_DELAY_SLACK_MS, `遷移があると Enter から入力欄が出るまで最短 ${withMotion.toFixed(0)}ms（${listed(animated)}）、ないと最短 ${withoutMotion.toFixed(0)}ms（${listed(still)}）で、${INPUT_DELAY_SLACK_MS}ms を超えて遅れた`);
  await step(`mail › キーボードで Enter → すぐ「${MAIL_FIELD}」に入力（${TYPING_ROUNDS} 回ずつ交互）：打った文字は欠けず、入力欄が出るまで最短で遷移あり ${withMotion.toFixed(0)}ms（${listed(animated)}）・reduce ${withoutMotion.toFixed(0)}ms（${listed(still)}）`, { screen: "mail", fullPage: false });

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
    expect(look.name === "motion-drop, motion-fade-out" && look.duration === `${BASE_MS / 1000}s, ${CLOSE_MS / 1000}s` && look.delay === `0s, ${NOTICE_HOLD_MS / 1000}s`, `お知らせは上から入り ${NOTICE_HOLD_MS / 1000} 秒後に消えるはず: ${JSON.stringify(look)}`);
    await page.waitForFunction((selector) => Number(getComputedStyle(document.querySelector(selector)).opacity) === 1, NOTICE, { timeout: 1_000 });
    const startedAt = Date.now();
    await page.waitForFunction((selector) => Number(getComputedStyle(document.querySelector(selector)).opacity) === 0, NOTICE, { timeout: NOTICE_HOLD_MS + NOTICE_SLACK_MS });
    const goneAfter = Date.now() - startedAt;
    expect(goneAfter >= NOTICE_HOLD_MS - NOTICE_SLACK_MS, `お知らせが ${goneAfter}ms で早く消えた`);
    await step(`runs › ボタン「書き出す」${round} 回目 → 「ダウンロードを始めました」が上から入り、約 ${(goneAfter / 1000).toFixed(1)} 秒で消える（文言は読み上げ用に残る）`, { screen: "runs", fullPage: false });
  }
}
