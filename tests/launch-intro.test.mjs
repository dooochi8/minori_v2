import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { cssRules, splitTopLevel } from "./helpers/css-rules.mjs";

const store = await import("../apps/client/dist/types/app/launch-intro/launch-intro-store.js");
const physics = await import("../apps/client/dist/types/app/launch-intro/swipe-physics.js");
const model = { ...store, ...physics };
const css = await readFile(new URL("../apps/client/app/launch-intro/launch-intro.css", import.meta.url), "utf8");

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, String(value)); },
  };
}

function device({ local = memoryStorage(), session = memoryStorage(), pathname = "/" } = {}) {
  return { local, session, store: model.createLaunchIntroStore({ local: () => local, session: () => session, pathname: () => pathname }) };
}

const brokenStorage = () => { throw new Error("SecurityError"); };

test("初回の起動は A、A を終えたあとの新しい起動は C を出し、判定は端末の localStorage に残る", () => {
  const local = memoryStorage();
  const first = device({ local });
  assert.equal(first.store.get(), "first");
  assert.equal(local.values.has(model.LAUNCH_INTRO_SEEN_KEY), false, "A を見終わる前に既読にしない");
  first.store.finish();
  assert.equal(first.store.get(), "none");
  assert.equal(local.getItem(model.LAUNCH_INTRO_SEEN_KEY), "1");

  const second = device({ local });
  assert.equal(second.store.get(), "returning");
  second.store.finish();
  assert.equal(device({ local }).store.get(), "returning");
});

test("同じ起動の中で再読み込みや / への移動をしても演出は出し直さない", () => {
  const session = memoryStorage();
  const local = memoryStorage();
  assert.equal(device({ local, session }).store.get(), "first");
  assert.equal(device({ local, session }).store.get(), "none");
});

test("ホーム以外の URL で起動したら演出を出さず、その起動の中であとから / へ移っても出さない", () => {
  const session = memoryStorage();
  for (const pathname of ["/login", "/shared/abc", "/invitation/xyz", "/ai/mail"]) {
    assert.equal(device({ pathname, session: memoryStorage() }).store.get(), "none", pathname);
  }
  assert.equal(device({ pathname: "/verify-email", session }).store.get(), "none");
  assert.equal(device({ pathname: "/", session }).store.get(), "none");
});

test("get は起動ごとに1回だけ判定し、何度呼んでも同じ値を返す", () => {
  const launch = device().store;
  assert.equal(launch.get(), "first");
  assert.equal(launch.get(), "first");
});

test("finish は購読者に知らせ、購読解除後は知らせない", () => {
  const launch = device().store;
  launch.get();
  let calls = 0;
  const unsubscribe = launch.subscribe(() => { calls += 1; });
  launch.finish();
  assert.equal(calls, 1);
  launch.finish();
  assert.equal(calls, 1, "終わったあとの finish は何もしない");
  unsubscribe();
  const second = device({ local: memoryStorage({ [model.LAUNCH_INTRO_SEEN_KEY]: "1" }) }).store;
  second.subscribe(() => { calls += 1; })();
  second.get();
  second.finish();
  assert.equal(calls, 1, "購読を解除した通知先には知らせない");
});

test("C を終えても既読の値は書き換えない", () => {
  const local = memoryStorage({ [model.LAUNCH_INTRO_SEEN_KEY]: "1" });
  const launch = device({ local }).store;
  assert.equal(launch.get(), "returning");
  local.values.clear();
  launch.finish();
  assert.equal(local.values.size, 0);
});

test("localStorage が読めない端末は毎回 A で止めず C を出し、sessionStorage が使えなくても判定できる", () => {
  const blockedLocal = model.createLaunchIntroStore({ local: brokenStorage, session: () => memoryStorage(), pathname: () => "/" });
  assert.equal(blockedLocal.get(), "returning");
  blockedLocal.finish();
  assert.equal(blockedLocal.get(), "none");
  const blockedSession = model.createLaunchIntroStore({ local: () => memoryStorage(), session: brokenStorage, pathname: () => "/" });
  assert.equal(blockedSession.get(), "first");
  blockedSession.finish();
  assert.equal(blockedSession.get(), "none");
});

test("上スワイプは距離か速さが足りれば飛び、足りなければ戻り、ほとんど動かなければタップとして始める", () => {
  const height = 800;
  assert.deepEqual(model.releaseOutcome({ deltaY: -3, deltaX: 2, velocity: 0, height }), { kind: "tap" });
  assert.deepEqual(model.releaseOutcome({ deltaY: -60, deltaX: 0, velocity: -0.1, height }), { kind: "return" });
  assert.deepEqual(model.releaseOutcome({ deltaY: -60, deltaX: 0, velocity: -1.4, height }), { kind: "fly", velocity: 1.4 });
  assert.deepEqual(model.releaseOutcome({ deltaY: -height * 0.3, deltaX: 0, velocity: -0.05, height }), { kind: "fly", velocity: model.FLY_MIN_VELOCITY });
  assert.deepEqual(model.releaseOutcome({ deltaY: 120, deltaX: 0, velocity: 1.5, height }), { kind: "return" });
  assert.deepEqual(model.releaseOutcome({ deltaY: -40, deltaX: 0, velocity: 0.8, height }), { kind: "return" }, "最後に下へ戻した指では飛ばない");
  assert.deepEqual(model.releaseOutcome({ deltaY: 0, deltaX: 40, velocity: 0, height }), { kind: "return" });
});

test("離す直前の速さは直近 100ms の指の動きから測る", () => {
  assert.equal(model.releaseVelocity([]), 0);
  assert.equal(model.releaseVelocity([{ y: 400, time: 0 }]), 0);
  const samples = [
    { y: 500, time: 0 },
    { y: 498, time: 400 },
    { y: 480, time: 450 },
    { y: 400, time: 500 },
  ];
  assert.equal(model.releaseVelocity(samples), (400 - 498) / 100);
});

test("下へ引くと抵抗がかかり、上へはそのまま指に付いてくる", () => {
  assert.equal(model.dragOffset(-120), -120);
  assert.equal(model.dragOffset(100), 100 * model.DOWNWARD_RESISTANCE);
});

test("飛ぶ時間は離した速さから決め、短すぎず長すぎない範囲に収める", () => {
  assert.equal(model.flyDurationMs(600, 2), 300);
  assert.equal(model.flyDurationMs(600, 100), model.FLY_MIN_MS);
  assert.equal(model.flyDurationMs(5000, 0.6), model.FLY_MAX_MS);
  assert.equal(model.flyDurationMs(300, 0), Math.round(300 / model.FLY_DEFAULT_VELOCITY));
});

const declarations = (body) => splitTopLevel(body, /;/u).map((line) => {
  const index = line.indexOf(":");
  return [line.slice(0, index).trim(), line.slice(index + 1).trim()];
});

test("演出の動きは transform と opacity だけで作る", () => {
  const rules = cssRules(css);
  const keyframeRules = rules.filter((rule) => rule.conditions.some((condition) => condition.startsWith("@keyframes")));
  assert.ok(keyframeRules.length > 0);
  for (const rule of keyframeRules) {
    for (const [property] of declarations(rule.body)) {
      assert.ok(["transform", "opacity"].includes(property), `${rule.conditions.join(" ")} ${rule.selectors.join(",")}: ${property}`);
    }
  }
  for (const rule of rules) {
    for (const [property, value] of declarations(rule.body)) {
      if (property === "transition") assert.match(value, /^(none( !important)?|(transform|opacity)\s.*)$/u, `${rule.selectors.join(",")}: transition: ${value}`);
      if (property === "transition-property") assert.match(value, /^(transform|opacity)$/u);
    }
  }
  const defined = new Set([...css.matchAll(/@keyframes ([\w-]+)/gu)].map((match) => match[1]));
  for (const match of css.matchAll(/animation:\s*([\w-]+)/gu)) {
    if (match[1] !== "none") assert.ok(defined.has(match[1]), `未定義の keyframes: ${match[1]}`);
  }
});

test("localStorage に書けない端末では既読を残せず、次の起動も A になる（読み取りの失敗とは区別する）", () => {
  const local = { getItem: () => null, setItem: () => { throw new Error("QuotaExceededError"); } };
  const first = device({ local });
  assert.equal(first.store.get(), "first");
  first.store.finish();
  assert.equal(device({ local }).store.get(), "first");
});

test("pnpm drive は既定で同じ起動の記録を入れて演出を抑え、初期値を差し替えたシナリオだけ演出を出す", async () => {
  const harness = await import("../scripts/verify-app.mjs");
  const seeded = (entries) => {
    const session = memoryStorage();
    const previous = globalThis.window;
    globalThis.window = { sessionStorage: session };
    try {
      harness.seedSessionStorage(entries);
    } finally {
      globalThis.window = previous;
    }
    return device({ session }).store.get();
  };
  assert.equal(seeded(harness.DEFAULT_INITIAL_SESSION_STORAGE), "none");
  const scenario = await import("../.agents/skills/verify/scenarios/launch-intro.mjs");
  assert.equal(seeded(scenario.initialSessionStorage ?? harness.DEFAULT_INITIAL_SESSION_STORAGE), "first");
});
