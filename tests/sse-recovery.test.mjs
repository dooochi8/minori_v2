import assert from "node:assert/strict";
import http from "node:http";
import test from "node:test";

import { DISPATCH_HOLD_MAX_MS, DISPATCH_HOLD_PATH, DISPATCH_SETTLEMENT_SQL_PREFIX, createDispatchHold, isDispatchSettlementSql, withDispatchHold } from "../scripts/dispatch-hold.mjs";
import { createFramePlan, eventsRequest, frameSequence, frameType, splitSseFrames, startFaultProxy } from "../scripts/sse-fault-proxy.mjs";
import { BROWSER_RETRY_WINDOW_MS, CONTROL_PATTERN, OFFLINE_FAILURE, OFFLINE_MS, PATTERNS, PASS_RATE, cursorsReused, expectedSubject, faultApplied, formatJst, renderReport, summarize } from "../scripts/sse-recovery.mjs";
import { VERIFY_APP_D1_TOKEN_VAR } from "../scripts/verify-app-d1.mjs";

const FRAME = (sequence, type, status) => `id: ${sequence}\nevent: ${type}\ndata: {"runId":"r","sequence":${sequence},"type":"${type}","status":"${status}"}\n\n`;
const ACCEPTED = FRAME(1, "accepted", "queued");
const COMPLETED = FRAME(2, "completed", "succeeded");

test("SSE の本文を frame に分け、id から sequence を、event から種類を読む", () => {
  const { frames, rest } = splitSseFrames(`${ACCEPTED}${COMPLETED}id: 3\nevent: x`);
  assert.deepEqual(frames, [ACCEPTED, COMPLETED]);
  assert.equal(rest, "id: 3\nevent: x");
  assert.deepEqual(frames.map(frameSequence), [1, 2]);
  assert.deepEqual(frames.map(frameType), ["accepted", "completed"]);
  assert.equal(frameSequence("event: accepted\n\n"), null);
  assert.equal(frameType("id: 1\n\n"), null);
});

function playPlan(fault, frames) {
  const plan = createFramePlan(fault);
  if (plan.resetsBeforeFrames) return { written: [], reset: true, applied: true };
  const written = [];
  for (const frame of frames) {
    const step = plan.next(frame);
    if (step.write !== "") written.push(step.write);
    if (step.reset) return { written, reset: true, applied: true };
  }
  return { written, ...plan.end() };
}

test("切断の計画は、frame の数で切るか、終端の frame を途中で切る。計画どおりに切れなければ applied を false にする", () => {
  assert.deepEqual(playPlan({ kind: "pass" }, [ACCEPTED, COMPLETED]), { written: [ACCEPTED, COMPLETED], reset: false, applied: true });
  assert.deepEqual(playPlan({ kind: "reset-after-frames", frames: 1 }, [ACCEPTED, COMPLETED]), { written: [ACCEPTED], reset: true, applied: true });
  assert.deepEqual(playPlan({ kind: "reset-after-frames", frames: 0 }, [COMPLETED]), { written: [], reset: true, applied: true });
  assert.deepEqual(playPlan({ kind: "reset-after-frames", frames: 2 }, [ACCEPTED]), { written: [ACCEPTED], reset: true, applied: false });
  const mid = playPlan({ kind: "reset-mid-terminal" }, [ACCEPTED, COMPLETED]);
  assert.equal(mid.reset, true);
  assert.equal(mid.applied, true);
  assert.equal(mid.written[0], ACCEPTED);
  assert.ok(COMPLETED.startsWith(mid.written[1]) && mid.written[1].length < COMPLETED.length && !mid.written[1].endsWith("\n\n"));
  assert.deepEqual(playPlan({ kind: "reset-mid-terminal" }, [ACCEPTED]), { written: [ACCEPTED], reset: true, applied: false });
  assert.throws(() => createFramePlan({ kind: "reset-before-response" }).next(ACCEPTED), /本文を作れない/u);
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
    const proxy = await startFaultProxy({ decide: (connection) => faults[connection.index] });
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

test("各パターンは決めた接続で決めた切断を返し、実行を終わらせるきっかけを1回だけ呼ぶ", async () => {
  const byId = Object.fromEntries([...PATTERNS, CONTROL_PATTERN].map((pattern) => [pattern.id, pattern]));
  assert.deepEqual(await decisions(byId["right-after-send"]), { faults: ["reset-before-response", "pass", "pass", "pass"], calls: ["releaseLater"] });
  assert.deepEqual(await decisions(byId["first-event"]), { faults: ["reset-after-frames:1", "pass", "pass", "pass"], calls: ["releaseLater"] });
  assert.deepEqual(await decisions(byId["mid-run"]), { faults: ["pass", "reset-after-frames:0", "pass", "pass"], calls: ["releaseLater"] });
  assert.deepEqual(await decisions(byId["before-completed"]), { faults: ["pass", "reset-after-frames:0", "pass", "pass"], calls: ["completeRun"] });
  assert.deepEqual(await decisions(byId["completed-lost"]), { faults: ["pass", "reset-mid-terminal", "pass", "pass"], calls: ["completeRun"] });
  assert.deepEqual(await decisions(byId["offline-over-30s"]), { faults: ["pass", "pass", "pass", "pass"], calls: ["goOffline"] });
  assert.deepEqual(await decisions(byId["cursor-reuse"]), { faults: ["reset-after-frames:1", "reset-before-response", "pass", "pass"], calls: ["releaseLater"] });
  assert.deepEqual(await decisions(byId.control), { faults: ["pass", "pass", "pass", "pass"], calls: ["releaseLater"] });
});

test("切断が効いたかは、中継の切断・ページの失敗・ブラウザの送り直し・オフラインの失敗・保留の期限切れで見る", () => {
  const [sending] = PATTERNS;
  const offline = PATTERNS.find((pattern) => pattern.offline);
  const reset = { fault: "reset-before-response", applied: true, at: 0, finishedAt: 10 };
  const later = { fault: "pass", applied: true, at: 10 + BROWSER_RETRY_WINDOW_MS };
  const failed = { pageFailures: ["net::ERR_CONNECTION_RESET"] };
  assert.equal(faultApplied(sending, [reset, later], failed), true);
  assert.equal(faultApplied(sending, [reset, later], { pageFailures: [] }), false);
  assert.equal(faultApplied(sending, [reset, { ...later, at: 11 }], failed), false);
  assert.equal(faultApplied(sending, [reset, later], { ...failed, holdExpired: true }), false);
  assert.equal(faultApplied(sending, [{ fault: "reset-after-frames", applied: false }], failed), false);
  assert.equal(faultApplied(sending, [{ fault: "pass", applied: true }], failed), false);
  assert.equal(faultApplied(sending, [], failed), false);
  assert.equal(faultApplied(offline, [{ fault: "pass", applied: true }], { offlineMs: OFFLINE_MS, pageFailures: [OFFLINE_FAILURE] }), true);
  assert.equal(faultApplied(offline, [{ fault: "pass", applied: true }], { offlineMs: OFFLINE_MS, pageFailures: [] }), false);
  assert.equal(faultApplied(offline, [{ fault: "pass", applied: true }], { offlineMs: OFFLINE_MS - 1, pageFailures: [OFFLINE_FAILURE] }), false);
  assert.equal(faultApplied(offline, [], {}), false);
  assert.equal(faultApplied(CONTROL_PATTERN, [{ fault: "pass", applied: true }], { pageFailures: [] }), true);
  assert.equal(faultApplied(CONTROL_PATTERN, [{ fault: "pass", applied: true }], failed), false);
  assert.equal(faultApplied(CONTROL_PATTERN, [{ fault: "reset-before-response", applied: true }], { pageFailures: [] }), false);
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
  return { pattern: pattern.id, label: pattern.label, control: pattern.control === true, faultApplied: true, recovered: true, manualRecovered: false, attempts: 1, newRuns: 1, uiState: "結果本文", ...overrides };
}

test("集計は対照を除いた7パターンで率を出し、対照の失敗・切断の不発・再実行・余分な Run・cursor の不一致と未到達が1件でもあれば不合格にする", () => {
  assert.equal(PATTERNS.length, 7);
  assert.equal(new Set(PATTERNS.map((pattern) => pattern.id)).size, 7);
  const all = PATTERNS.flatMap((pattern) => Array.from({ length: 10 }, () => trial(pattern)));
  const control = Array.from({ length: 10 }, () => trial(CONTROL_PATTERN));
  const passing = summarize([...all, ...control]);
  assert.deepEqual([passing.total, passing.recovered, passing.controlHeld, passing.passed], [70, 70, true, true]);
  const brokenControl = summarize([...all, ...control.map((entry, index) => index === 0 ? { ...entry, recovered: false, uiState: "x" } : entry)]);
  assert.deepEqual([brokenControl.recovered, brokenControl.controlHeld, brokenControl.passed], [70, false, false]);
  const notApplied = summarize(all.map((entry, index) => index === 0 ? { ...entry, faultApplied: false } : entry));
  assert.deepEqual([notApplied.recovered, notApplied.rows[0].invalid, notApplied.rows[0].failures, notApplied.passed], [69, 1, { 切断が効かなかった: 1 }, false]);
  const errored = summarize(all.map((entry, index) => index === 0 ? { pattern: entry.pattern, label: entry.label, control: false, error: "boom", faultApplied: false, recovered: false, manualRecovered: false, uiState: "試行のエラー" } : entry));
  assert.deepEqual([errored.rows[0].invalid, errored.rows[0].reExecuted, errored.rows[0].extraRuns, errored.rows[0].failures, errored.passed], [1, 0, 0, { 試行のエラー: 1 }, false]);
  assert.equal(summarize(all.map((entry, index) => index === 0 ? { ...entry, cursors: { ok: true, reached: false } } : entry)).passed, false);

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
  assert.match(report, /\| 送信直後 \| 1 \| 1（100\.0%） \| 0 \| 0 \| 0 \| 0 \| 0（0） \| — \|/u);
  assert.match(report, /\| 初期 delta \| 1 \| 0（0\.0%） \| 1 \| 0 \| 0 \| 0 \| 0（0） \| 接続できない ×1 \|/u);
  assert.match(report, /自動で復元 1 回（50\.0%）、再取得ボタンを含めると 2 回（100\.0%）/u);
  assert.match(report, /満たさない/u);
});
