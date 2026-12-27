import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";

import { DISPATCH_HOLD_PATH, DISPATCH_SETTLEMENT_SQL_PREFIX, createDispatchHold, isDispatchSettlementSql, withDispatchHold } from "../scripts/dispatch-hold.mjs";
import { eventsRequest, frameSequence, plannedBody, splitSseFrames, startFaultProxy } from "../scripts/sse-fault-proxy.mjs";
import { CONTROL_PATTERN, PATTERNS, PASS_RATE, cursorsReused, formatJst, renderReport, summarize } from "../scripts/sse-recovery.mjs";
import { VERIFY_APP_D1_TOKEN_VAR } from "../scripts/verify-app-d1.mjs";

const FRAME = (sequence, type, status) => `id: ${sequence}\nevent: ${type}\ndata: {"runId":"r","sequence":${sequence},"type":"${type}","status":"${status}"}\n\n`;
const ACCEPTED = FRAME(1, "accepted", "queued");
const COMPLETED = FRAME(2, "completed", "succeeded");

test("SSE の本文を frame に分け、id から sequence を読む", () => {
  const { frames, rest } = splitSseFrames(`${ACCEPTED}${COMPLETED}id: 3\nevent: x`);
  assert.deepEqual(frames, [ACCEPTED, COMPLETED]);
  assert.equal(rest, "id: 3\nevent: x");
  assert.deepEqual(frames.map(frameSequence), [1, 2]);
  assert.equal(frameSequence("event: accepted\n\n"), null);
});

test("切断の計画は、frame の数で切るか、最後の frame を途中で切る。frame がなければ途中で切れない", () => {
  assert.deepEqual(plannedBody([ACCEPTED, COMPLETED], { kind: "pass" }), { chunks: [ACCEPTED, COMPLETED], reset: false });
  assert.deepEqual(plannedBody([ACCEPTED, COMPLETED], { kind: "reset-after-frames", frames: 1 }), { chunks: [ACCEPTED], reset: true });
  assert.deepEqual(plannedBody([COMPLETED], { kind: "reset-after-frames", frames: 0 }), { chunks: [], reset: true });
  const mid = plannedBody([ACCEPTED, COMPLETED], { kind: "reset-mid-frame" });
  assert.equal(mid.reset, true);
  assert.equal(mid.chunks[0], ACCEPTED);
  assert.ok(COMPLETED.startsWith(mid.chunks[1]) && mid.chunks[1].length < COMPLETED.length && !mid.chunks[1].endsWith("\n\n"));
  assert.throws(() => plannedBody([], { kind: "reset-mid-frame" }), /frame が1つもない/u);
  assert.throws(() => plannedBody([ACCEPTED], { kind: "reset-before-response" }), /本文を作れない/u);
});

test("events の URL だけを切断の対象にし、runId と cursor を読む", () => {
  assert.deepEqual(eventsRequest(new URL("http://localhost/api/v1/ai-runs/run%201/events?cursor=3")), { runId: "run 1", cursor: 3 });
  assert.deepEqual(eventsRequest(new URL("http://localhost/api/v1/ai-runs/r/events")), { runId: "r", cursor: null });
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
      response.on("end", () => resolve({ status: response.statusCode, text, reset: !response.complete }));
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
    const faults = [{ kind: "reset-before-response" }, { kind: "reset-after-frames", frames: 1 }, { kind: "reset-mid-frame" }, { kind: "pass" }];
    const proxy = await startFaultProxy({ decide: (connection) => faults[connection.index] });
    try {
      assert.deepEqual(await getThroughProxy(proxy.origin, `${upstream}/other`), { status: 200, text: "plain", reset: false });
      const before = await getThroughProxy(proxy.origin, `${upstream}/api/v1/ai-runs/r/events?cursor=0`);
      assert.equal(before.status, null);
      const afterOne = await getThroughProxy(proxy.origin, `${upstream}/api/v1/ai-runs/r/events?cursor=0`);
      assert.deepEqual([afterOne.status, afterOne.text, afterOne.reset], [200, ACCEPTED, true]);
      const mid = await getThroughProxy(proxy.origin, `${upstream}/api/v1/ai-runs/r/events?cursor=1`);
      assert.equal(mid.reset, true);
      assert.ok(mid.text.startsWith(ACCEPTED) && mid.text.length < ACCEPTED.length + COMPLETED.length);
      const passed = await getThroughProxy(proxy.origin, `${upstream}/api/v1/ai-runs/r/events?cursor=1`);
      assert.deepEqual([passed.status, passed.text, passed.reset], [200, `${ACCEPTED}${COMPLETED}`, false]);
      assert.deepEqual(proxy.connections("r").map(({ index, cursor, fault, delivered }) => ({ index, cursor, fault, delivered })), [
        { index: 0, cursor: 0, fault: "reset-before-response", delivered: [] },
        { index: 1, cursor: 0, fault: "reset-after-frames", delivered: [1] },
        { index: 2, cursor: 1, fault: "reset-mid-frame", delivered: [1] },
        { index: 3, cursor: 1, fault: "pass", delivered: [1, 2] },
      ]);
      assert.deepEqual(proxy.connections("other-run"), []);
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
    pending: () => pending.length,
  };
}

test("保留は結果を保存する batch だけを止め、外すと進む。ほかの batch と D1 の値は素通しする", async () => {
  assert.equal(isDispatchSettlementSql(`${DISPATCH_SETTLEMENT_SQL_PREFIX} ELSE 'failed' END`), true);
  assert.equal(isDispatchSettlementSql("UPDATE ai_runs SET status = 'running'"), false);
  const clock = manualWait();
  const hold = createDispatchHold({ wait: clock.wait });
  const database = fakeDatabase();
  let settled = false;
  const worker = withDispatchHold({
    async fetch(request, env) {
      assert.equal(env.DB.marker, "kept");
      if (new URL(request.url).pathname === "/other") {
        await env.DB.batch([env.DB.prepare("SELECT 1").bind()]);
        return new Response("other");
      }
      await env.DB.batch([env.DB.prepare("SELECT 1"), env.DB.prepare(`${DISPATCH_SETTLEMENT_SQL_PREFIX} END`).bind(1, 2)]);
      settled = true;
      return new Response("settled");
    },
  }, hold);
  const env = { DB: database, [VERIFY_APP_D1_TOKEN_VAR]: "token" };

  hold.hold();
  const settlement = worker.fetch(new Request("http://local/settle"), env, {});
  assert.equal(await (await worker.fetch(new Request("http://local/other"), env, {})).text(), "other");
  await Promise.resolve();
  assert.deepEqual(hold.state(), { holding: true, waiting: 1, released: 0 });
  clock.tick();
  await Promise.resolve();
  assert.equal(settled, false);
  hold.release();
  clock.tick();
  assert.equal(await (await settlement).text(), "settled");
  assert.deepEqual(hold.state(), { holding: false, waiting: 0, released: 1 });
  assert.deepEqual(database.batches, [["SELECT 1"], ["SELECT 1", `${DISPATCH_SETTLEMENT_SQL_PREFIX} END`]]);
});

test("保留の窓口は run の D1 トークンがないと 403 で、hold・release・状態の取得だけを受ける", async () => {
  const hold = createDispatchHold();
  const worker = withDispatchHold({ fetch: () => new Response("app") }, hold);
  const env = { DB: fakeDatabase(), [VERIFY_APP_D1_TOKEN_VAR]: "token" };
  const call = (init = {}) => worker.fetch(new Request(`http://local${DISPATCH_HOLD_PATH}`, init), env, {});
  const auth = { authorization: "Bearer token", "content-type": "application/json" };
  assert.equal((await call()).status, 403);
  assert.equal((await call({ method: "POST", headers: { authorization: "Bearer wrong" }, body: JSON.stringify({ action: "hold" }) })).status, 403);
  assert.deepEqual(await (await call({ method: "POST", headers: auth, body: JSON.stringify({ action: "hold" }) })).json(), { holding: true, waiting: 0, released: 0 });
  assert.deepEqual(await (await call({ headers: auth })).json(), { holding: true, waiting: 0, released: 0 });
  assert.equal((await call({ method: "POST", headers: auth, body: JSON.stringify({ action: "drop" }) })).status, 400);
  assert.equal((await call({ method: "DELETE", headers: auth })).status, 405);
  assert.deepEqual(await (await call({ method: "POST", headers: auth, body: JSON.stringify({ action: "release" }) })).json(), { holding: false, waiting: 0, released: 0 });
  assert.equal(await (await worker.fetch(new Request("http://local/api/health"), env, {})).text(), "app");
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
  return { pattern: pattern.id, label: pattern.label, recovered: true, manualRecovered: false, attempts: 1, newRuns: 1, uiState: "結果本文", ...overrides };
}

test("集計は対照を除いた7パターンで率を出し、再実行・余分な Run・cursor の不一致が1件でもあれば不合格にする", () => {
  assert.equal(PATTERNS.length, 7);
  assert.equal(new Set(PATTERNS.map((pattern) => pattern.id)).size, 7);
  const all = PATTERNS.flatMap((pattern) => Array.from({ length: 10 }, () => trial(pattern)));
  const control = Array.from({ length: 10 }, () => trial(CONTROL_PATTERN, { recovered: false, uiState: "x" }));
  const passing = summarize([...all, ...control]);
  assert.deepEqual([passing.total, passing.recovered, passing.passed], [70, 70, true]);

  const threeMisses = all.map((entry, index) => index < 3 ? { ...entry, recovered: false, manualRecovered: true, uiState: "接続できない" } : entry);
  const sixtySeven = summarize(threeMisses);
  assert.equal(sixtySeven.recovered, 67);
  assert.equal(sixtySeven.withManual, 70);
  assert.equal(sixtySeven.rate >= PASS_RATE, true);
  assert.equal(sixtySeven.passed, true);
  const four = summarize(all.map((entry, index) => index < 4 ? { ...entry, recovered: false } : entry));
  assert.equal(four.passed, false);

  assert.equal(summarize(all.map((entry, index) => index === 0 ? { ...entry, attempts: 2 } : entry)).passed, false);
  assert.equal(summarize(all.map((entry, index) => index === 0 ? { ...entry, newRuns: 2 } : entry)).passed, false);
  assert.equal(summarize(all.map((entry, index) => index === 0 ? { ...entry, cursors: { ok: false, reached: true } } : entry)).passed, false);
  assert.equal(summarize([]).passed, false);
});

test("報告は JST の日時・HEAD・測定先・端末と、パターンごとの成功数を出す", () => {
  assert.equal(formatJst(new Date("2026-12-27T02:59:14Z")), "2026-12-27 11:59:14 JST");
  const summary = summarize([trial(PATTERNS[0]), trial(PATTERNS[1], { recovered: false, manualRecovered: true, uiState: "接続できない" })]);
  const report = renderReport({ meta: { startedAtJst: "a", finishedAtJst: "b", head: "abc", dirty: false, target: "ローカル", device: "Chromium", trials: 1, releaseDelayMs: 300 }, summary });
  assert.match(report, /HEAD：`abc`\n/u);
  assert.match(report, /\| 送信直後 \| 1 \| 1（100\.0%） \| 0 \| 0 \| 0 \| 0（0） \| — \|/u);
  assert.match(report, /\| 初期 delta \| 1 \| 0（0\.0%） \| 1 \| 0 \| 0 \| 0（0） \| 接続できない ×1 \|/u);
  assert.match(report, /自動で復元 1 回（50\.0%）、再取得ボタンを含めると 2 回（100\.0%）/u);
  assert.match(report, /満たさない/u);
});
