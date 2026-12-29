import assert from "node:assert/strict";
import test from "node:test";

import { ChatRunTrial } from "../dist/transport/chat-run/trial.js";
import { createChatRunTrialRouter } from "../dist/transport/chat-run/trial-router.js";
import { createDurableStorage } from "./helpers/fake-durable-storage.mjs";
import { refusalOf } from "./helpers/refusal.mjs";

const NOW = Date.parse("2026-12-29T00:00:00.000Z");
const HOUR_MS = 60 * 60 * 1_000;
const session = { sessionId: "session-1", userId: "operator-1" };
const operatorRow = {
  session_expires_at: NOW + HOUR_MS, session_created_at: NOW - HOUR_MS, session_updated_at: NOW - HOUR_MS,
  email_verified: 1, user_status: "active", user_state_count: 1, operator_user_id: session.userId,
};
const trialUrl = "/ops/chat-run-trials/11111111-1111-4111-8111-111111111111";

function createRig(t, { operator = async () => operatorRow, getSession = async () => session, environment = {} } = {}) {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const names = [];
  const objects = new Map();
  const bindings = {
    APP_ENV: "development",
    CF_VERSION_METADATA: { id: "version-a" },
    DB: { prepare: () => ({ bind: () => ({ first: operator }), first: async () => ({ reachable: 1 }) }) },
    CHAT_RUN_TRIALS: {
      idFromName: (name) => { names.push(name); return name; },
      get(name) {
        if (!objects.has(name)) objects.set(name, new ChatRunTrial({ storage: createDurableStorage().connect().storage }, bindings));
        return { fetch: (url, init) => objects.get(name).fetch(new Request(url, init)) };
      },
    },
    ...environment,
  };
  const router = createChatRunTrialRouter({
    getVerifiedSession: getSession,
    isTrustedOrigin: (request) => request.headers.get("origin") === "https://trusted.example",
    readJson: (request) => request.json(),
  });
  const call = (path, { origin = "https://trusted.example", method, body } = {}) =>
    router.request(path, { method, body, headers: origin === null ? {} : { origin } }, bindings);
  const put = (body, options) => call(trialUrl, { method: "PUT", body, ...options });
  return { call, put, names };
}

const plan = (seconds) => JSON.stringify({ seconds, cpu_load: false });

test("運営者は自分の番号の試しだけを始めて続きを取り、応答に API の版が付く", async (t) => {
  const { call, put, names } = createRig(t);
  const started = await put(plan(1));
  assert.deepEqual([started.status, started.headers.get("x-chat-run-worker-version")], [200, "version-a"]);
  assert.equal((await started.json()).status, "preparing");
  const read = await call(`${trialUrl}/partial?cursor=0`, { origin: null });
  assert.deepEqual([read.status, (await read.json()).trial.seconds], [200, 1]);
  assert.deepEqual(new Set(names), new Set([`operator-1:${trialUrl.split("/").at(-1)}`]));
});

test("形の違う秒数・位置と、始めていない番号を、理由を分けて断る", async (t) => {
  const { call, put } = createRig(t);
  for (const body of [plan(0), plan(601), plan(1.5), plan("1"), '{"seconds":1}', "[]", "not json"]) assert.deepEqual(await refusalOf(await put(body)), [400, "INVALID_CHAT_RUN_TRIAL"], body);
  assert.deepEqual(await refusalOf(await call(`${trialUrl}/partial?cursor=0`)), [404, "CHAT_RUN_TRIAL_NOT_FOUND"]);
  await put(plan(1));
  assert.deepEqual(await refusalOf(await call(`${trialUrl}/partial`)), [400, "INVALID_CHAT_RUN_CURSOR"]);
});

test("運営者と確かめられない要求と、確かめる途中の障害では、Object に届かず 404 になる", async (t) => {
  const refusals = {
    "本番": [{ environment: { APP_ENV: "production" } }],
    "部品なし": [{ environment: { CHAT_RUN_TRIALS: undefined } }],
    "未ログイン": [{ getSession: async () => null }],
    "運営者でない人": [{ operator: async () => null }],
    "DB の障害": [{ operator: async () => { throw new Error("D1_ERROR"); } }],
    "ログインの確認の障害": [{ getSession: async () => { throw new Error("SESSION_UNAVAILABLE"); } }],
    "知らない送信元": [{}, { origin: "https://attacker.example" }],
  };
  for (const [who, [rig, request]] of Object.entries(refusals)) {
    const { call, put, names } = createRig(t, rig);
    assert.deepEqual(await refusalOf(await put(plan(1), request)), [404, "NOT_FOUND"], who);
    assert.deepEqual(await refusalOf(await call(`${trialUrl}/partial?cursor=0`, request)), [404, "NOT_FOUND"], who);
    assert.deepEqual(names, [], who);
    t.mock.timers.reset();
  }
  const { call, put, names } = createRig(t);
  assert.equal((await put(plan(1), { origin: null })).status, 404, "送信元なしの書き込み");
  assert.equal((await call("/ops/chat-run-trials/not-a-uuid/partial?cursor=0")).status, 404, "番号の形が違う");
  assert.deepEqual(names, []);
});
