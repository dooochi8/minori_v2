import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import test from "node:test";

import { DISPATCH_HOLD_MAX_MS, DISPATCH_HOLD_PATH, DISPATCH_SETTLEMENT_SQL_PREFIX, SETTLEMENT_RUN_ID_PLACEHOLDER, createDispatchHold, isDispatchSettlementSql, withDispatchHold } from "../scripts/dispatch-hold.mjs";
import { CUT_AFTER_DATA_MS, createFramePlayer, eventsRequest, frameSequence, frameType, playFrames, splitSseFrames, startFaultProxy } from "../scripts/sse-fault-proxy.mjs";
import { ABORTED_FAILURE, ALL_PATTERNS, CONTROL_PATTERN, OFFLINE_FAILURE, OFFLINE_MS, PATTERNS, PASS_RATE, boundedInteger, cursorsReused, eventsCursor, expectedSubject, faultApplied, formatJst, renderReport, selectedPatterns, summarize } from "../scripts/sse-recovery.mjs";
import { VERIFY_APP_D1_TOKEN_VAR } from "../scripts/verify-app-d1.mjs";
import { repositoryRoot } from "../scripts/verify-app.mjs";

const FRAME = (sequence, type, status) => `id: ${sequence}\nevent: ${type}\ndata: {"runId":"r","sequence":${sequence},"type":"${type}","status":"${status}"}\n\n`;
const ACCEPTED = FRAME(1, "accepted", "queued");
const COMPLETED = FRAME(2, "completed", "succeeded");
const byId = Object.fromEntries(ALL_PATTERNS.map((pattern) => [pattern.id, pattern]));

test("SSE の本文を frame に分け、id から sequence を、event から種類を読む", () => {
  const { frames, rest } = splitSseFrames(`${ACCEPTED}${COMPLETED}id: 3\nevent: x`);
  assert.deepEqual(frames, [ACCEPTED, COMPLETED]);
  assert.equal(rest, "id: 3\nevent: x");
  assert.deepEqual(frames.map(frameSequence), [1, 2]);
  assert.deepEqual(frames.map(frameType), ["accepted", "completed"]);
  assert.equal(frameSequence("event: accepted\n\n"), null);
  assert.equal(frameType("id: 1\n\n"), null);
});

const MID_TERMINAL = playFrames({ kind: "reset-mid-terminal" }, [ACCEPTED, COMPLETED]).writes[1];

for (const [name, fault, frames, expected] of [
  ["切らない", { kind: "pass" }, [ACCEPTED, COMPLETED], { writes: [ACCEPTED, COMPLETED], delivered: [1, 2], cut: false, applied: true }],
  ["1件届けて切る", { kind: "reset-after-frames", frames: 1 }, [ACCEPTED, COMPLETED], { writes: [ACCEPTED], delivered: [1], cut: true, applied: true }],
  ["ヘッダーの後で切る", { kind: "reset-after-frames", frames: 0 }, [COMPLETED], { writes: [], delivered: [], cut: true, applied: true }],
  ["届く frame が足りなければ切れなかったことにする", { kind: "reset-after-frames", frames: 2 }, [ACCEPTED], { writes: [ACCEPTED], delivered: [1], cut: true, applied: false }],
  ["終端の frame を半分で切る", { kind: "reset-mid-terminal" }, [ACCEPTED, COMPLETED], { writes: [ACCEPTED, MID_TERMINAL], delivered: [1], cut: true, applied: true }],
  ["終端が来なければ切れなかったことにする", { kind: "reset-mid-terminal" }, [ACCEPTED], { writes: [ACCEPTED], delivered: [1], cut: true, applied: false }],
]) {
  test(`切断の計画：${name}`, () => {
    assert.deepEqual(playFrames(fault, frames), expected);
  });
}

test("終端の frame の半分は、frame の区切りを含まない先頭の一部にする", () => {
  assert.ok(COMPLETED.startsWith(MID_TERMINAL));
  assert.ok(MID_TERMINAL.length > 0 && MID_TERMINAL.length < COMPLETED.length);
  assert.equal(MID_TERMINAL.includes("\n\n"), false);
});

test("応答の前に切る計画は本文を作らず、知らない種類は拒む", () => {
  assert.throws(() => createFramePlayer({ kind: "reset-before-response" }), /本文を作らない/u);
  assert.throws(() => playFrames({ kind: "drop" }, [ACCEPTED]), /知らない切断の種類: drop/u);
});

test("events の URL だけを切断の対象にし、runId と cursor を読む", () => {
  assert.deepEqual(eventsRequest(new URL("http://localhost/api/v1/ai-runs/run%201/events?cursor=3")), { runId: "run 1", cursor: 3 });
  assert.deepEqual(eventsRequest(new URL("http://localhost/api/v1/ai-runs/r/events")), { runId: "r", cursor: 0 });
  assert.equal(eventsRequest(new URL("http://localhost/api/v1/ai-runs/r")), null);
  assert.equal(eventsRequest(new URL("http://localhost/api/v1/ai-runs/r/events/x")), null);
});

async function withUpstream(handler, body) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    return await body(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function getThroughProxy(proxyOrigin, url) {
  const proxy = new URL(proxyOrigin);
  return new Promise((resolve) => {
    const request = http.request({ host: proxy.hostname, port: proxy.port, method: "GET", path: url, headers: { host: new URL(url).host, connection: "close" } }, (response) => {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => { text += chunk; });
      response.on("end", () => resolve({ status: response.statusCode, text, reset: !response.complete, connection: response.headers.connection }));
      response.on("aborted", () => resolve({ status: response.statusCode, text, reset: true }));
      response.on("error", () => resolve({ status: response.statusCode, text, reset: true }));
    });
    request.on("error", (error) => resolve({ status: null, text: "", reset: true, error: error.code }));
    request.end();
  });
}

test("中継は events 以外をそのまま通し、events は計画どおり本物の切断で切る", async () => {
  await withUpstream((request, response) => {
    if (request.url.startsWith("/api/v1/ai-runs/r/events")) {
      response.writeHead(200, { "content-type": "text/event-stream; charset=UTF-8" });
      response.end(`${ACCEPTED}${COMPLETED}`);
      return;
    }
    response.writeHead(200, { "content-type": "text/plain" });
    response.end("plain");
  }, async (upstream) => {
    const faults = [{ kind: "reset-before-response" }, { kind: "reset-after-frames", frames: 1 }, { kind: "reset-mid-terminal" }, { kind: "pass" }];
    let afterCalls = 0;
    faults[3] = { kind: "pass", after: () => { afterCalls += 1; } };
    const proxy = await startFaultProxy();
    proxy.setDecider((connection) => faults[connection.index]);
    try {
      const other = await getThroughProxy(proxy.origin, `${upstream}/other`);
      assert.deepEqual([other.status, other.text, other.reset, other.connection], [200, "plain", false, "close"]);
      const before = await getThroughProxy(proxy.origin, `${upstream}/api/v1/ai-runs/r/events?cursor=0`);
      assert.deepEqual([before.status, before.error], [null, "ECONNRESET"]);
      const afterOne = await getThroughProxy(proxy.origin, `${upstream}/api/v1/ai-runs/r/events?cursor=0`);
      assert.deepEqual([afterOne.status, afterOne.text, afterOne.reset], [200, ACCEPTED, true]);
      const mid = await getThroughProxy(proxy.origin, `${upstream}/api/v1/ai-runs/r/events?cursor=1`);
      assert.equal(mid.reset, true);
      assert.ok(mid.text.startsWith(ACCEPTED) && mid.text.length < ACCEPTED.length + COMPLETED.length);
      const passed = await getThroughProxy(proxy.origin, `${upstream}/api/v1/ai-runs/r/events?cursor=1`);
      assert.deepEqual([passed.status, passed.text, passed.reset], [200, `${ACCEPTED}${COMPLETED}`, false]);
      await finished(proxy, "r");
      assert.deepEqual(proxy.connections("r").map(({ index, cursor, fault, applied, delivered }) => ({ index, cursor, fault, applied, delivered })), [
        { index: 0, cursor: 0, fault: "reset-before-response", applied: true, delivered: [] },
        { index: 1, cursor: 0, fault: "reset-after-frames", applied: true, delivered: [1] },
        { index: 2, cursor: 1, fault: "reset-mid-terminal", applied: true, delivered: [1] },
        { index: 3, cursor: 1, fault: "pass", applied: true, delivered: [1, 2] },
      ]);
      assert.equal(afterCalls, 1);
      assert.deepEqual(proxy.connections("other-run"), []);
    } finally {
      await proxy.close();
    }
  });
});

test("中継は本文の途中で切るとき、最後の書き込みから決めた時間を置いてから接続を閉じる", async () => {
  await withUpstream((request, response) => {
    response.writeHead(200, { "content-type": "text/event-stream; charset=UTF-8" });
    response.end(`${ACCEPTED}${COMPLETED}`);
  }, async (upstream) => {
    const proxy = await startFaultProxy();
    proxy.setDecider(() => ({ kind: "reset-after-frames", frames: 1 }));
    try {
      const target = new URL(proxy.origin);
      const timing = await new Promise((resolve) => {
        const request = http.request({ host: target.hostname, port: target.port, method: "GET", path: `${upstream}/api/v1/ai-runs/r/events?cursor=0`, headers: { host: new URL(upstream).host } }, (response) => {
          let lastData = null;
          let text = "";
          response.setEncoding("utf8");
          response.on("data", (chunk) => { text += chunk; lastData = performance.now(); });
          response.on("close", () => resolve({ text, gap: performance.now() - lastData }));
        });
        request.end();
      });
      assert.equal(timing.text, ACCEPTED);
      assert.ok(timing.gap >= CUT_AFTER_DATA_MS - 5, `最後のデータから ${timing.gap}ms で閉じた`);
    } finally {
      await proxy.close();
    }
  });
});

async function finished(proxy, runId) {
  while (proxy.connections(runId).some((connection) => connection.finishedAt === undefined)) await new Promise((resolve) => { setImmediate(resolve); });
}

test("中継は frame が足りず切れなかった接続と、SSE でない応答を、切断が効かなかったものとして残す", async () => {
  await withUpstream((request, response) => {
    if (request.url.startsWith("/api/v1/ai-runs/short/events")) {
      response.writeHead(200, { "content-type": "text/event-stream; charset=UTF-8" });
      response.end(ACCEPTED);
      return;
    }
    response.writeHead(409, { "content-type": "application/json" });
    response.end("{\"error\":\"conflict\"}");
  }, async (upstream) => {
    const proxy = await startFaultProxy();
    proxy.setDecider(() => ({ kind: "reset-after-frames", frames: 2 }));
    try {
      const short = await getThroughProxy(proxy.origin, `${upstream}/api/v1/ai-runs/short/events?cursor=0`);
      assert.deepEqual([short.status, short.text, short.reset], [200, ACCEPTED, true]);
      const conflict = await getThroughProxy(proxy.origin, `${upstream}/api/v1/ai-runs/busy/events?cursor=0`);
      assert.deepEqual([conflict.status, conflict.text, conflict.reset], [409, "{\"error\":\"conflict\"}", false]);
      const pick = ({ fault, applied, status, delivered }) => ({ fault, applied, status, delivered });
      await finished(proxy, "short");
      await finished(proxy, "busy");
      assert.deepEqual(proxy.connections("short").map(pick), [{ fault: "reset-after-frames", applied: false, status: 200, delivered: [1] }]);
      assert.deepEqual(proxy.connections("busy").map(pick), [{ fault: "reset-after-frames", applied: false, status: 409, delivered: [] }]);
      assert.equal(faultApplied(byId["first-event"], proxy.connections("short"), { pageFailures: [{ cursor: 0, error: "net::ERR_INCOMPLETE_CHUNKED_ENCODING" }] }), false);
    } finally {
      await proxy.close();
    }
  });
});

function fakeDatabase() {
  const batches = [];
  return {
    batches,
    prepare(sql) {
      const statement = { sql, values: [], bind(...values) { return { ...statement, values }; } };
      return statement;
    },
    batch(statements) {
      batches.push(statements.map((statement) => statement.sql));
      return Promise.resolve(statements.map(() => ({ results: [] })));
    },
    marker: "kept",
  };
}

function manualWait() {
  const pending = [];
  return {
    wait: () => new Promise((resolve) => { pending.push(resolve); }),
    tick: () => { for (const resolve of pending.splice(0)) resolve(); },
  };
}

const flush = () => new Promise((resolve) => { setImmediate(resolve); });

function settlementWorker(hold) {
  return withDispatchHold({
    async fetch(request, env) {
      assert.equal(env.DB.marker, "kept");
      const url = new URL(request.url);
      if (url.pathname === "/other") {
        await env.DB.batch([env.DB.prepare("SELECT 1").bind()]);
        return new Response("other");
      }
      const runId = url.searchParams.get("run");
      await env.DB.batch([env.DB.prepare("SELECT 1"), env.DB.prepare(`${DISPATCH_SETTLEMENT_SQL_PREFIX} END`).bind("completed", "settled", null, null, "now", runId, 0)]);
      return new Response(`settled ${runId}`);
    },
  }, hold);
}

test("保留は結果を保存する batch だけを止め、外すと進む。ほかの batch と D1 の値は素通しする", async () => {
  assert.equal(isDispatchSettlementSql(`${DISPATCH_SETTLEMENT_SQL_PREFIX} ELSE 'failed' END`), true);
  assert.equal(isDispatchSettlementSql("UPDATE ai_runs SET status = 'running'"), false);
  const clock = manualWait();
  const hold = createDispatchHold({ wait: clock.wait });
  const database = fakeDatabase();
  const worker = settlementWorker(hold);
  const env = { DB: database, [VERIFY_APP_D1_TOKEN_VAR]: "token" };

  hold.hold();
  let settled = null;
  const settlement = worker.fetch(new Request("http://local/settle?run=r1"), env, {}).then(async (response) => { settled = await response.text(); });
  assert.equal(await (await worker.fetch(new Request("http://local/other"), env, {})).text(), "other");
  await flush();
  assert.deepEqual(hold.state(), { holding: "all", waiting: { r1: 1 }, released: 0, expired: 0 });
  clock.tick();
  await flush();
  assert.equal(settled, null);
  hold.release();
  clock.tick();
  await settlement;
  assert.equal(settled, "settled r1");
  assert.deepEqual(hold.state(), { holding: null, waiting: {}, released: 1, expired: 0 });
  assert.deepEqual(database.batches, [["SELECT 1"], ["SELECT 1", `${DISPATCH_SETTLEMENT_SQL_PREFIX} END`]]);
});

test("Run を指定した保留はその Run の保存だけを止め、ほかの Run は進める", async () => {
  const clock = manualWait();
  const hold = createDispatchHold({ wait: clock.wait });
  const worker = settlementWorker(hold);
  const env = { DB: fakeDatabase(), [VERIFY_APP_D1_TOKEN_VAR]: "token" };
  hold.hold("r1");
  let first = null;
  const held = worker.fetch(new Request("http://local/settle?run=r1"), env, {}).then(async (response) => { first = await response.text(); });
  assert.equal(await (await worker.fetch(new Request("http://local/settle?run=r2"), env, {})).text(), "settled r2");
  await flush();
  assert.equal(first, null);
  assert.deepEqual(hold.state().waiting, { r1: 1 });
  hold.release();
  clock.tick();
  await held;
  assert.equal(first, "settled r1");
});

test("保留は外し忘れても上限の時間で外れ、外れた回数を数える", async () => {
  let now = 0;
  const clock = manualWait();
  const hold = createDispatchHold({ wait: clock.wait, now: () => now });
  const worker = settlementWorker(hold);
  const env = { DB: fakeDatabase(), [VERIFY_APP_D1_TOKEN_VAR]: "token" };
  hold.hold();
  let done = null;
  const held = worker.fetch(new Request("http://local/settle?run=r1"), env, {}).then(async (response) => { done = await response.text(); });
  await flush();
  now = DISPATCH_HOLD_MAX_MS - 1;
  clock.tick();
  await flush();
  assert.equal(done, null);
  now = DISPATCH_HOLD_MAX_MS;
  clock.tick();
  await held;
  assert.equal(done, "settled r1");
  assert.equal(hold.state().expired, 1);
});

test("保留の窓口は run の D1 トークンがないと 403 で、hold・release・状態の取得だけを受ける", async () => {
  const hold = createDispatchHold();
  const worker = withDispatchHold({ fetch: () => new Response("app") }, hold);
  const env = { DB: fakeDatabase(), [VERIFY_APP_D1_TOKEN_VAR]: "token" };
  const call = (init = {}) => worker.fetch(new Request(`http://local${DISPATCH_HOLD_PATH}`, init), env, {});
  const auth = { authorization: "Bearer token", "content-type": "application/json" };
  const post = (body, headers = auth) => call({ method: "POST", headers, body: JSON.stringify(body) });
  assert.equal((await call()).status, 403);
  assert.equal((await post({ action: "hold" }, { authorization: "Bearer wrong" })).status, 403);
  assert.deepEqual(await (await post({ action: "hold" })).json(), { holding: "all", waiting: {}, released: 0, expired: 0 });
  assert.deepEqual(await (await post({ action: "hold", runId: "r9" })).json(), { holding: "r9", waiting: {}, released: 0, expired: 0 });
  assert.deepEqual(await (await call({ headers: auth })).json(), { holding: "r9", waiting: {}, released: 0, expired: 0 });
  assert.equal((await post({ action: "hold", runId: "" })).status, 400);
  assert.equal((await post({ action: "hold", runId: 3 })).status, 400);
  assert.equal((await post({ action: "drop" })).status, 400);
  assert.equal((await call({ method: "DELETE", headers: auth })).status, 405);
  assert.deepEqual(await (await post({ action: "release" })).json(), { holding: null, waiting: {}, released: 0, expired: 0 });
  assert.equal(await (await worker.fetch(new Request("http://local/api/health"), env, {})).text(), "app");
});

test("同じ env には同じ包んだ env を渡す（env ごとの使い回しを壊さない）", async () => {
  const seen = [];
  const worker = withDispatchHold({ fetch: (request, env) => { seen.push(env); return new Response("ok"); } });
  const env = { DB: fakeDatabase() };
  await worker.fetch(new Request("http://local/a"), env, {});
  await worker.fetch(new Request("http://local/b"), env, {});
  assert.equal(seen[0], seen[1]);
  assert.notEqual(seen[0], env);
});

function recordingTrial() {
  const calls = [];
  return {
    calls,
    releaseLater: () => { calls.push("releaseLater"); },
    completeRun: async () => { calls.push("completeRun"); },
    goOffline: () => { calls.push("goOffline"); },
  };
}

async function decisions(pattern, count = 4) {
  const trial = recordingTrial();
  const faults = [];
  for (let index = 0; index < count; index += 1) {
    const fault = await pattern.decide({ index }, trial);
    fault.after?.();
    faults.push(fault.kind === "reset-after-frames" ? `${fault.kind}:${fault.frames}` : fault.kind);
  }
  return { faults, calls: trial.calls };
}

for (const [id, faults, calls] of [
  ["right-after-send", ["reset-before-response", "pass", "pass", "pass"], ["releaseLater"]],
  ["first-event", ["reset-after-frames:1", "pass", "pass", "pass"], ["releaseLater"]],
  ["mid-run", ["pass", "reset-after-frames:0", "pass", "pass"], ["releaseLater"]],
  ["before-completed", ["pass", "reset-after-frames:0", "pass", "pass"], ["completeRun"]],
  ["completed-lost", ["pass", "reset-mid-terminal", "pass", "pass"], ["completeRun"]],
  ["offline-over-30s", ["pass", "pass", "pass", "pass"], ["goOffline"]],
  ["cursor-reuse", ["reset-after-frames:1", "reset-before-response", "pass", "pass"], ["releaseLater"]],
  ["control", ["pass", "pass", "pass", "pass"], ["releaseLater"]],
]) {
  test(`${byId[id].label}は決めた接続で決めた切断を返し、実行を終わらせるきっかけを1回だけ呼ぶ`, async () => {
    assert.deepEqual(await decisions(byId[id]), { faults, calls });
  });
}

const RESET = "net::ERR_CONNECTION_RESET";
const cutAt = (cursor, overrides = {}) => ({ cursor, fault: "reset-before-response", applied: true, ...overrides });
const passAt = (cursor) => ({ cursor, fault: "pass", applied: true });
const failureAt = (cursor, error = RESET) => ({ cursor, error });

for (const [name, pattern, connections, context, expected] of [
  ["切った接続と同じ cursor の失敗をページが受ければ効いた", "right-after-send", [cutAt(0), passAt(0)], { pageFailures: [failureAt(0)] }, true],
  ["ページが失敗を受けなければ（ブラウザが送り直した）効いていない", "right-after-send", [cutAt(0), passAt(0)], { pageFailures: [] }, false],
  ["失敗の cursor が切った接続と違えば効いていない", "right-after-send", [cutAt(0), passAt(0)], { pageFailures: [failureAt(1)] }, false],
  ["ページを閉じるときの中止は失敗に数えない", "right-after-send", [cutAt(0), passAt(0)], { pageFailures: [failureAt(0, ABORTED_FAILURE)] }, false],
  ["2回切ったら同じ cursor の失敗が2回いる", "cursor-reuse", [cutAt(0, { fault: "reset-after-frames" }), cutAt(1), passAt(1)], { pageFailures: [failureAt(0), failureAt(1)] }, true],
  ["2回切って失敗が1回なら効いていない", "cursor-reuse", [cutAt(0, { fault: "reset-after-frames" }), cutAt(1), passAt(1)], { pageFailures: [failureAt(0)] }, false],
  ["保留が上限で外れたら効いていない", "right-after-send", [cutAt(0)], { pageFailures: [failureAt(0)], holdExpired: true }, false],
  ["中継で計画どおり切れなければ効いていない", "first-event", [cutAt(0, { fault: "reset-after-frames", applied: false })], { pageFailures: [failureAt(0)] }, false],
  ["切った接続がなければ効いていない", "first-event", [passAt(0)], { pageFailures: [failureAt(0)] }, false],
  ["接続がなければ効いていない", "first-event", [], { pageFailures: [failureAt(0)] }, false],
  ["オフラインが続き、オフラインの失敗を受ければ効いた", "offline-over-30s", [passAt(0)], { offlineMs: OFFLINE_MS, pageFailures: [failureAt(1, OFFLINE_FAILURE)] }, true],
  ["オフラインの失敗がなければ効いていない", "offline-over-30s", [passAt(0)], { offlineMs: OFFLINE_MS, pageFailures: [failureAt(1)] }, false],
  ["オフラインが短ければ効いていない", "offline-over-30s", [passAt(0)], { offlineMs: OFFLINE_MS - 1, pageFailures: [failureAt(1, OFFLINE_FAILURE)] }, false],
  ["オフラインにならなければ効いていない", "offline-over-30s", [], {}, false],
  ["対照は切らず失敗もなければ成り立つ", "control", [passAt(0)], { pageFailures: [] }, true],
  ["対照で中止だけなら成り立つ", "control", [passAt(0)], { pageFailures: [failureAt(0, ABORTED_FAILURE)] }, true],
  ["対照で失敗があれば成り立たない", "control", [passAt(0)], { pageFailures: [failureAt(0)] }, false],
  ["対照で切断が入れば成り立たない", "control", [cutAt(0)], { pageFailures: [] }, false],
  ["対照で接続がなければ成り立たない", "control", [], { pageFailures: [] }, false],
]) {
  test(`切断が効いたか：${name}`, () => {
    assert.equal(faultApplied(byId[pattern], connections, context), expected);
  });
}

test("ページの通信の失敗は events の URL からだけ cursor を読む", () => {
  assert.equal(eventsCursor("http://localhost:15173/api/v1/ai-runs/r/events?cursor=2"), 2);
  assert.equal(eventsCursor("http://localhost:15173/api/v1/ai-runs/r/events"), 0);
  assert.equal(eventsCursor("http://localhost:15173/api/v1/ai-runs/r/events?cursor=x"), null);
  assert.equal(eventsCursor("http://localhost:15173/api/v1/ai-runs/r"), null);
});

test("--patterns は知っている id だけを順に選び、--trials などは範囲の外を拒む", () => {
  assert.deepEqual(selectedPatterns(undefined).map((pattern) => pattern.id), ALL_PATTERNS.map((pattern) => pattern.id));
  assert.deepEqual(selectedPatterns("control, mid-run").map((pattern) => pattern.id), ["control", "mid-run"]);
  assert.throws(() => selectedPatterns("mid-run,nope"), /--patterns の nope はない/u);
  assert.equal(boundedInteger("trials", undefined, 10, 100, 1), 10);
  assert.equal(boundedInteger("trials", "3", 10, 100, 1), 3);
  for (const value of ["0", "101", "1.5", "x"]) assert.throws(() => boundedInteger("trials", value, 10, 100, 1), /--trials は 1〜100 の整数にする/u);
});

test("結果本文の件名は JSON の subject だけを読み、読めなければ null にする", () => {
  assert.equal(expectedSubject(JSON.stringify({ subject: "件名", body: "本文" })), "件名");
  assert.equal(expectedSubject("{"), null);
  assert.equal(expectedSubject(JSON.stringify({ subject: "" })), null);
  assert.equal(expectedSubject(null), null);
  assert.equal(expectedSubject("null"), null);
});

test("cursor の再利用は、各接続の cursor が直前までに届いた最後の sequence と同じかで見る", () => {
  assert.deepEqual(cursorsReused([
    { cursor: 0, delivered: [1] },
    { cursor: 1, delivered: [] },
    { cursor: 1, delivered: [2] },
  ]), { ok: true, reached: true, received: [{ cursor: 0, expected: 0 }, { cursor: 1, expected: 1 }, { cursor: 1, expected: 1 }] });
  assert.equal(cursorsReused([{ cursor: 0, delivered: [1] }, { cursor: 0, delivered: [] }]).ok, false);
  assert.deepEqual(cursorsReused([{ cursor: 0, delivered: [1] }]), { ok: true, reached: false, received: [{ cursor: 0, expected: 0 }] });
});

function trial(pattern, overrides = {}) {
  return { kind: "measured", pattern: pattern.id, label: pattern.label, control: pattern.check === "control", faultApplied: true, recovered: true, manualRecovered: false, attempts: 1, newRuns: 1, uiState: "結果本文", ...overrides };
}

test("集計は対照を除いた7パターンで率を出し、対照の失敗・切断の不発・再実行・余分な Run・cursor の不一致と未到達が1件でもあれば不合格にする", () => {
  assert.equal(PATTERNS.length, 7);
  assert.equal(new Set(PATTERNS.map((pattern) => pattern.id)).size, 7);
  const all = PATTERNS.flatMap((pattern) => Array.from({ length: 10 }, () => trial(pattern)));
  const control = Array.from({ length: 10 }, () => trial(CONTROL_PATTERN));
  const withControl = (entries) => summarize([...entries, ...control]);
  const passing = summarize([...all, ...control]);
  assert.deepEqual([passing.total, passing.recovered, passing.controlHeld, passing.passed], [70, 70, true, true]);
  const brokenControl = summarize([...all, ...control.map((entry, index) => index === 0 ? { ...entry, recovered: false, uiState: "x" } : entry)]);
  assert.deepEqual([brokenControl.recovered, brokenControl.controlHeld, brokenControl.passed], [70, false, false]);
  const notApplied = withControl(all.map((entry, index) => index === 0 ? { ...entry, faultApplied: false } : entry));
  assert.deepEqual([notApplied.recovered, notApplied.rows[0].invalid, notApplied.rows[0].failures, notApplied.passed], [69, 1, { 切断が効かなかった: 1 }, false]);
  const errored = withControl(all.map((entry, index) => index === 0 ? { kind: "error", pattern: entry.pattern, label: entry.label, control: false, error: "boom", uiState: "試行のエラー", durationMs: 5 } : entry));
  assert.deepEqual([errored.rows[0].errors, errored.rows[0].invalid, errored.rows[0].reExecuted, errored.rows[0].extraRuns, errored.rows[0].failures, errored.passed], [1, 0, 0, 0, { 試行のエラー: 1 }, false]);
  assert.equal(withControl(all.map((entry, index) => index === 0 ? { ...entry, cursors: { ok: true, reached: false } } : entry)).passed, false);

  const threeMisses = all.map((entry, index) => index < 3 ? { ...entry, recovered: false, manualRecovered: true, uiState: "接続できない" } : entry);
  const sixtySeven = summarize([...threeMisses, ...control]);
  assert.equal(sixtySeven.recovered, 67);
  assert.equal(sixtySeven.withManual, 70);
  assert.equal(sixtySeven.rate >= PASS_RATE, true);
  assert.equal(sixtySeven.passed, true);
  const four = summarize([...all.map((entry, index) => index < 4 ? { ...entry, recovered: false } : entry), ...control]);
  const noControl = summarize(all);
  assert.deepEqual([noControl.recovered, noControl.controlHeld, noControl.complete, noControl.passed], [70, false, false, false]);
  const partial = summarize([...all.filter((entry) => entry.pattern !== "mid-run"), ...control]);
  assert.deepEqual([partial.rate, partial.complete, partial.passed], [1, false, false]);
  const fewer = summarize([...all.filter((entry, index) => index !== 0), ...control]);
  assert.deepEqual([fewer.complete, fewer.passed], [false, false]);
  assert.equal(four.passed, false);

  assert.equal(withControl(all.map((entry, index) => index === 0 ? { ...entry, attempts: 2 } : entry)).passed, false);
  assert.equal(withControl(all.map((entry, index) => index === 0 ? { ...entry, newRuns: 2 } : entry)).passed, false);
  assert.equal(withControl(all.map((entry, index) => index === 0 ? { ...entry, cursors: { ok: false, reached: true } } : entry)).passed, false);
  assert.equal(summarize([]).passed, false);
});

test("報告は JST の日時・HEAD・測定先・端末と、パターンごとの成功数を出す", () => {
  assert.equal(formatJst(new Date("2026-12-27T02:59:14Z")), "2026-12-27 11:59:14 JST");
  const summary = summarize([trial(PATTERNS[0]), trial(PATTERNS[1], { recovered: false, manualRecovered: true, uiState: "接続できない" })]);
  const report = renderReport({ meta: { startedAtJst: "a", finishedAtJst: "b", head: "abc", dirty: false, target: "ローカル", device: "Chromium", trials: 1, releaseDelayMs: 300 }, summary });
  assert.match(report, /HEAD：`abc`\n/u);
  assert.match(report, /\| 送信直後 \| 1 \| 1（100\.0%） \| 0 \| 0 \| 0 \| 0 \| 0 \| 0（0） \| — \|/u);
  assert.match(report, /\| 初期 delta \| 1 \| 0（0\.0%） \| 1 \| 0 \| 0 \| 0 \| 0 \| 0（0） \| 接続できない ×1 \|/u);
  assert.match(report, /対照（切断なし）を回していないので/u);
  assert.match(report, /自動で復元 1 回（50\.0%）、再取得ボタンを含めると 2 回（100\.0%）/u);
  assert.match(report, /部分測定なので判定しない/u);
  const invalidRow = renderReport({ meta: { startedAtJst: "a", finishedAtJst: "b", head: "abc", dirty: false, target: "ローカル", device: "Chromium", trials: 2, releaseDelayMs: 300 }, summary: summarize([trial(PATTERNS[0]), trial(PATTERNS[0], { faultApplied: false })]) });
  assert.match(invalidRow, /\| 送信直後 \| 2 \| 1（100\.0%） \| 0 \| 1 \|/u);
});

function topLevelArguments(source, from) {
  const values = [];
  let depth = 0;
  let current = "";
  for (const character of source.slice(from)) {
    if (character === ")" && depth === 0) break;
    if (character === "(") depth += 1;
    if (character === ")") depth -= 1;
    if (character === "," && depth === 0) {
      values.push(current.trim());
      current = "";
    } else {
      current += character;
    }
  }
  return [...values, current.trim()].filter(Boolean);
}

test("bind の引数は括弧の中のカンマで分けない", () => {
  assert.deepEqual(topLevelArguments("a, f(b, c), d) rest", 0), ["a", "f(b, c)", "d"]);
});

test("保留が見分ける結果の保存の SQL と Run の位置は、apps/api の保存の SQL と bind の順に一致する", async () => {
  const source = await readFile(path.join(repositoryRoot, "apps/api/src/domain/ai/persistence-private.ts"), "utf8");
  const start = source.indexOf(`"${DISPATCH_SETTLEMENT_SQL_PREFIX}`);
  assert.notEqual(start, -1, "persistence-private.ts に結果の保存の SQL が見つからない（保留が止められない）");
  assert.equal(source.indexOf(`"${DISPATCH_SETTLEMENT_SQL_PREFIX}`, start + 1), -1);
  const statement = source.slice(start, source.indexOf("\n", start));
  assert.match(statement, new RegExp(`WHERE id = \\${SETTLEMENT_RUN_ID_PLACEHOLDER} `, "u"));
  const bindStart = source.indexOf(".bind(", start) + ".bind(".length;
  const binds = topLevelArguments(source, bindStart);
  assert.equal(binds.length, 7);
  assert.equal(binds[Number(SETTLEMENT_RUN_ID_PLACEHOLDER.slice(1)) - 1], "input.run.id");
});

test("定時処理（scheduled）にも同じ包んだ env を渡し、保留を効かせる", async () => {
  const clock = manualWait();
  const hold = createDispatchHold({ wait: clock.wait });
  const env = { DB: fakeDatabase() };
  let settled = false;
  const worker = withDispatchHold({
    fetch: () => new Response("app"),
    async scheduled(controller, scheduledEnv) {
      await scheduledEnv.DB.batch([scheduledEnv.DB.prepare(`${DISPATCH_SETTLEMENT_SQL_PREFIX} END`).bind("completed", "settled", null, null, "now", "r1", 0)]);
      settled = true;
    },
  }, hold);
  hold.hold();
  const running = worker.scheduled({}, env, {});
  await flush();
  assert.equal(settled, false);
  assert.deepEqual(hold.state().waiting, { r1: 1 });
  hold.release();
  clock.tick();
  await running;
  assert.equal(settled, true);
});
