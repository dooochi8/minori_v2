import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { cssRules, declarations } from "./helpers/css-rules.mjs";

const model = await import("../apps/client/dist/types/app/launch-intro/launch-intro-store.js");
const { createSignedInMarker, SIGNED_IN_MARKER_KEY } = await import("../apps/client/dist/types/app/signed-in-marker.js");
const css = await readFile(new URL("../apps/client/app/launch-intro/launch-intro.css", import.meta.url), "utf8");

function memoryStorage(initial = {}) {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, String(value)); },
    removeItem: (key) => { values.delete(key); },
  };
}

function device({ local = memoryStorage(), session = memoryStorage(), pathname = "/", reducedMotion = () => false } = {}) {
  const marker = createSignedInMarker(() => local);
  return { marker, store: model.createLaunchIntroStore({ signedIn: marker.read, reducedMotion, session: () => session, pathname: () => pathname }) };
}

const brokenStorage = () => { throw new Error("SecurityError"); };

test("ログインしていない端末の起動は毎回5つの実の演出を出し、ログイン中の端末は短い演出を出す", () => {
  const local = memoryStorage();
  const first = device({ local });
  assert.equal(first.store.get(), "orchard");
  first.store.finish();
  assert.equal(first.store.get(), "none");
  assert.equal(device({ local }).store.get(), "orchard", "見終わってもログインするまでは次の起動でも出す");

  first.marker.remember();
  assert.equal(device({ local }).store.get(), "brief");
  first.marker.forget();
  assert.equal(device({ local }).store.get(), "orchard");
});

test("視差効果を減らす設定ではログイン前でも5つの実を出さず、途中で設定を戻しても始めない", () => {
  let reduced = true;
  const launch = device({ reducedMotion: () => reduced }).store;
  assert.equal(launch.get(), "brief");
  reduced = false;
  assert.equal(launch.get(), "brief");
});

test("同じ起動の中で再読み込みや / への移動をしても演出は出し直さない", () => {
  const session = memoryStorage();
  assert.equal(device({ session }).store.get(), "orchard");
  assert.equal(device({ session }).store.get(), "none");
});

test("ホーム以外の URL で起動したら演出を出さず、その起動の中であとから / へ移っても出さない", () => {
  const session = memoryStorage();
  for (const pathname of ["/login", "/shared/abc", "/invitation/xyz", "/ai/mail"]) {
    assert.equal(device({ pathname, session: memoryStorage() }).store.get(), "none", pathname);
  }
  assert.equal(device({ pathname: "/verify-email", session }).store.get(), "none");
  assert.equal(device({ pathname: "/", session }).store.get(), "none");
});

test("判定は起動ごとに1回だけで、演出の途中でログインが確かめられても種類を変えない", () => {
  const launch = device();
  assert.equal(launch.store.get(), "orchard");
  launch.marker.remember();
  assert.equal(launch.store.get(), "orchard");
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
  const second = device().store;
  second.subscribe(() => { calls += 1; })();
  second.get();
  second.finish();
  assert.equal(calls, 1, "購読を解除した通知先には知らせない");
});

test("localStorage が読めない端末は毎回4.4秒待たせず短い演出にし、sessionStorage が使えなくても判定できる", () => {
  const unreadable = createSignedInMarker(brokenStorage);
  assert.equal(unreadable.read(), "unreadable");
  const blockedLocal = model.createLaunchIntroStore({ signedIn: unreadable.read, reducedMotion: () => false, session: () => memoryStorage(), pathname: () => "/" });
  assert.equal(blockedLocal.get(), "brief");
  blockedLocal.finish();
  assert.equal(blockedLocal.get(), "none");
  const blockedSession = model.createLaunchIntroStore({ signedIn: () => "signed_out", reducedMotion: () => false, session: brokenStorage, pathname: () => "/" });
  assert.equal(blockedSession.get(), "orchard");
  blockedSession.finish();
  assert.equal(blockedSession.get(), "none");
});

test("ログイン中の印は書けない・消せない端末でも投げず、本人の情報を入れない", () => {
  const unwritable = createSignedInMarker(() => ({ getItem: () => null, setItem: brokenStorage, removeItem: brokenStorage }));
  unwritable.remember();
  unwritable.forget();
  assert.equal(unwritable.read(), "signed_out");
  const local = memoryStorage();
  createSignedInMarker(() => local).remember();
  assert.deepEqual([...local.values], [[SIGNED_IN_MARKER_KEY, "1"]]);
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
  assert.equal(seeded(scenario.initialSessionStorage ?? harness.DEFAULT_INITIAL_SESSION_STORAGE), "orchard");
});
