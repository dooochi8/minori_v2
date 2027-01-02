import assert from "node:assert/strict";
import test from "node:test";

import {
  AI_RUN_FETCH_MAX_RETRIES,
  AI_RUN_HISTORY_LIMIT,
  AI_RUN_RETRY_BACKOFF_MS,
  AI_RUN_SSE_MAX_CURSOR_RESETS,
  AI_RUN_SSE_MAX_IDLE_RECONNECTS,
  fetchAiRun,
  fetchAiRunRetryingUnavailable,
  fetchAiRunHistory,
  isAiRunHistoryPeriodValid,
  toAiRunHistoryQuery,
  formatAiRunUpdatedAt,
  observeAiRunEvents,
  parseAiRunHistoryResponse,
  parseAiRunResponse,
} from "../apps/client/dist/types/app/ai-results/model.js";

const updatedAt = "2026-09-28T00:00:00.000Z";

function historyItem(overrides = {}) {
  return {
    runId: "run-1",
    organizationId: "garden-a",
    userId: "user-a",
    featureId: "mail",
    status: "succeeded",
    settlementStatus: "settled",
    resultReference: "artifact-1",
    summary: null,
    updatedAt,
    title: null,
    resultAvailable: true,
    pinned: false,
    archived: false,
    ...overrides,
  };
}

test("履歴projectionは本人・園の一致とbounded itemsを要求する", () => {
  const page = {
    organizationId: "garden-a",
    userId: "user-a",
    items: [historyItem()],
    nextCursor: null,
  };
  assert.deepEqual(parseAiRunHistoryResponse(page, "garden-a", "user-a"), { ...page, skippedIds: [] });
  assert.deepEqual(
    parseAiRunHistoryResponse(
      { ...page, userId: "other-user", items: [historyItem({ userId: "other-user" })] },
      "garden-a",
      "user-a",
    ),
    { kind: "identity_mismatch" },
  );
  assert.deepEqual(
    parseAiRunHistoryResponse(
      { ...page, organizationId: "garden-b", items: [historyItem({ organizationId: "garden-b" })] },
      "garden-a",
      "user-a",
    ),
    { kind: "identity_mismatch" },
  );
  assert.equal(parseAiRunHistoryResponse({ ...page, userId: 42 }, "garden-a", "user-a"), null);
  assert.equal(parseAiRunHistoryResponse({ ...page, userId: "other-user" }, "garden-a", "user-a"), null);
  assert.equal(parseAiRunHistoryResponse({ ...page, userId: "other-user", items: "malformed" }, "garden-a", "user-a"), null);
  assert.equal(parseAiRunHistoryResponse({ ...page, userId: "other-user", items: [{}] }, "garden-a", "user-a"), null);
  assert.equal(parseAiRunHistoryResponse({ ...page, items: [historyItem(), historyItem({ runId: "run-1" })] }, "garden-a", "user-a"), null);
  assert.equal(parseAiRunHistoryResponse({ ...page, items: Array.from({ length: AI_RUN_HISTORY_LIMIT + 1 }, (_, index) => historyItem({ runId: `run-${index}` })) }, "garden-a", "user-a"), null);
  assert.equal(parseAiRunHistoryResponse({ ...page, items: [historyItem({ updatedAt: "2026-09-28T00:00:00.0000Z" })] }, "garden-a", "user-a"), null);
  const named = { ...page, items: [historyItem({ title: "運動会のお知らせ", pinned: true, archived: true })] };
  assert.deepEqual(parseAiRunHistoryResponse(named, "garden-a", "user-a"), { ...named, skippedIds: [] });
  for (const broken of [{ title: "" }, { title: " 空白 " }, { title: "あ".repeat(81) }, { title: 1 }, { pinned: "true" }, { archived: undefined }, { resultAvailable: undefined }, { title: "期限切れ", resultAvailable: false }]) {
    assert.equal(parseAiRunHistoryResponse({ ...page, items: [historyItem(broken)] }, "garden-a", "user-a"), null, JSON.stringify(broken));
  }
});

test("詳細projectionはGET Runのsnake_caseを読み、結果はsucceededかつ精算済みか精算待ちだけ受け付ける", () => {
  const wire = {
    run_id: "run-1",
    organization_id: "garden-a",
    user_id: "user-a",
    feature_id: "mail",
    status: "succeeded",
    settlement_status: "settled",
    outcome: { kind: "completed", code: null },
    result: { reference: "artifact-1", content: "安全な結果" },
  };
  const record = {
    runId: "run-1",
    organizationId: "garden-a",
    userId: "user-a",
    featureId: "mail",
    status: "succeeded",
    settlementStatus: "settled",
    result: { reference: "artifact-1", content: "安全な結果" },
    outcome: { kind: "completed", code: null },
    artifactIds: [],
  };
  assert.deepEqual(parseAiRunResponse(wire, "run-1", "garden-a", "user-a"), record);
  assert.deepEqual(
    parseAiRunResponse({ ...wire, organization_id: "garden-b" }, "run-1", "garden-a", "user-a"),
    { kind: "identity_mismatch" },
  );
  assert.equal(parseAiRunResponse({ ...wire, run_id: "run-2" }, "run-1", "garden-a", "user-a"), null);
  assert.equal(parseAiRunResponse({ ...wire, organization_id: "garden-b", feature_id: "unknown-feature" }, "run-1", "garden-a", "user-a"), null);
  assert.equal(parseAiRunResponse({ ...wire, organization_id: "garden-b", status: "unknown" }, "run-1", "garden-a", "user-a"), null);
  assert.equal(parseAiRunResponse({ ...wire, status: "streaming", settlement_status: "not_started", result: null }, "run-1", "garden-a", "user-a").status, "streaming");
  assert.deepEqual(
    parseAiRunResponse({ ...wire, settlement_status: "reconciliation_pending" }, "run-1", "garden-a", "user-a").settlementStatus,
    "reconciliation_pending",
  );
  assert.equal(parseAiRunResponse({ ...wire, settlement_status: "not_started" }, "run-1", "garden-a", "user-a"), null);
  assert.equal(parseAiRunResponse({ ...wire, result: { reference: "artifact-1", content: "x".repeat(256 * 1024 + 1) } }, "run-1", "garden-a", "user-a"), null);
  assert.equal(parseAiRunResponse({ ...wire, result: { reference: "artifact-1", content: "<script>alert(1)</script>" } }, "run-1", "garden-a", "user-a").result.content, "<script>alert(1)</script>");
});

test("詳細projectionは応答のuser_idを今の本人と照合し、自分で本人を補わない", () => {
  const wire = {
    run_id: "run-1",
    organization_id: "garden-a",
    user_id: "user-a",
    feature_id: "illust",
    status: "queued",
    settlement_status: "not_started",
    outcome: null,
    result: null,
  };
  assert.equal(parseAiRunResponse(wire, "run-1", "garden-a", "user-a").userId, "user-a");
  assert.deepEqual(parseAiRunResponse({ ...wire, user_id: "user-b" }, "run-1", "garden-a", "user-a"), { kind: "identity_mismatch" });
  const { user_id: _omitted, ...withoutUser } = wire;
  for (const broken of [withoutUser, { ...wire, user_id: null }, { ...wire, user_id: "" }, { ...wire, user_id: 1 }]) {
    assert.equal(parseAiRunResponse(broken, "run-1", "garden-a", "user-a"), null, JSON.stringify(broken));
  }
});

test("履歴・詳細fetchはsame-origin credentialsとserver identityを使う", async () => {
  const calls = [];
  const request = async (input, init) => {
    calls.push({ input, init });
    if (String(input).includes("/ai-runs?")) {
      return new Response(JSON.stringify({ organizationId: "garden-a", userId: "user-a", items: [], nextCursor: null }), { status: 200 });
    }
    return new Response(JSON.stringify({
      run_id: "run-1", organization_id: "garden-a", user_id: "user-a", feature_id: "mail",
      status: "failed", settlement_status: "not_started", outcome: { kind: "completed", code: null }, result: null,
      updated_at: updatedAt, input: null,
    }), { status: 200 });
  };
  assert.deepEqual((await fetchAiRunHistory(request, "garden-a", "user-a")).kind, "ready");
  assert.deepEqual((await fetchAiRun(request, "run-1", "garden-a", "user-a")).kind, "ready");
  assert.match(calls[0].input, /^\/api\/v1\/organizations\/garden-a\/ai-runs\?limit=20$/u);
  assert.equal(calls[0].init.credentials, "same-origin");
  assert.equal(calls[1].input, "/api/v1/ai-runs/run-1?include=detail");
  assert.equal(calls[1].init.credentials, "same-origin");
  assert.deepEqual(await fetchAiRunHistory(request, "", "user-a"), { kind: "identity_unavailable" });
  await fetchAiRunHistory(request, "garden-a", "user-a", { filter: { feature: "nurie", from: "2026-10-01", to: "2026-10-02", archived: false }, cursor: "cursor-1" });
  assert.equal(
    calls.at(-1).input,
    "/api/v1/organizations/garden-a/ai-runs?limit=20&feature=nurie&from=2026-09-30T15%3A00%3A00.000Z&to=2026-10-02T15%3A00%3A00.000Z&cursor=cursor-1",
  );

  const staleIdentityRequest = async (input) => new Response(JSON.stringify(
    String(input).includes("/ai-runs?")
      ? { organizationId: "garden-a", userId: "user-b", items: [], nextCursor: null }
      : {
          run_id: "run-1", organization_id: "garden-a", user_id: "user-b", feature_id: "mail",
          status: "failed", settlement_status: "not_started", outcome: null, result: null,
        },
  ), { status: 200 });
  assert.deepEqual(await fetchAiRunHistory(staleIdentityRequest, "garden-a", "user-a"), { kind: "identity_mismatch" });
  assert.deepEqual(await fetchAiRun(staleIdentityRequest, "run-1", "garden-a", "user-a"), { kind: "identity_mismatch" });
});

function fakeConnectivity({ offline = () => false } = {}) {
  const delays = [];
  return {
    delays,
    isOffline: offline,
    waitForRetry: async (delayMs) => { delays.push(delayMs); },
  };
}

function sseFrame(runId, sequence, type, status) {
  return `id: ${sequence}\nevent: ${type}\ndata: ${JSON.stringify({ runId, sequence, type, status })}\n\n`;
}

function sseResponse(body) {
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

function cutAfter(text) {
  const bytes = new TextEncoder().encode(text);
  let delivered = false;
  return new Response(new ReadableStream({
    pull(controller) {
      if (delivered) {
        controller.error(new TypeError("network error"));
        return;
      }
      delivered = true;
      controller.enqueue(bytes);
    },
  }), { status: 200, headers: { "content-type": "text/event-stream" } });
}

function cursorOf(input) {
  return Number(new URL(String(input), "http://minori.invalid").searchParams.get("cursor"));
}

const COMPLETED = sseFrame("run-1", 2, "completed", "succeeded");
const ACCEPTED = sseFrame("run-1", 1, "accepted", "queued");

test("SSEはallowlistされた状態だけを観測し、409 cursorをbounded resetする", async () => {
  let callCount = 0;
  const events = [];
  const request = async (input) => {
    callCount += 1;
    assert.match(input, /\/api\/v1\/ai-runs\/run-1\/events\?cursor=/u);
    if (callCount === 1) return new Response("", { status: 409 });
    return new Response(
      "id: 1\nevent: completed\ndata: {\"runId\":\"run-1\",\"sequence\":1,\"type\":\"completed\",\"status\":\"succeeded\"}\n\n",
      { status: 200, headers: { "content-type": "text/event-stream" } },
    );
  };
  let resets = 0;
  const observed = await observeAiRunEvents({
    request,
    runId: "run-1",
    maxIdleReconnects: 2,
    connectivity: fakeConnectivity(),
    onCursorReset: async () => { resets += 1; return true; },
    onEvent: (event) => events.push(event),
  });
  assert.deepEqual(observed, { kind: "terminal", lastSequence: 1 });
  assert.equal(resets, 1);
  assert.deepEqual(events, [{ runId: "run-1", sequence: 1, type: "completed", status: "succeeded" }]);
});

test("UTC境界の日付表示はJSTを正本にする", () => {
  assert.equal(formatAiRunUpdatedAt("2026-09-28T14:30:00.000Z"), "9/28 23:30");
});

test("大きなcoalesced SSE chunkはframe単位で処理し、巨大な単一frameだけ拒否する", async () => {
  const frame = (sequence, padding = "") =>
    `id: ${sequence}\nevent: status\ndata: ${JSON.stringify({ runId: "run-many", sequence, type: "status", status: "running", padding })}\n\n`;
  const coalesced = Array.from({ length: 220 }, (_, index) => frame(index + 1)).join("");
  let events = 0;
  const accepted = await observeAiRunEvents({
    runId: "run-many",
    maxIdleReconnects: 0,
    connectivity: fakeConnectivity(),
    request: async (input) => new Response(
      input.endsWith("cursor=0") ? coalesced : "",
      { status: 200, headers: { "content-type": "text/event-stream" } },
    ),
    onEvent: () => { events += 1; },
  });
  assert.deepEqual(accepted, { kind: "exhausted", lastSequence: 220 });
  assert.equal(events, 220);

  const rejected = await observeAiRunEvents({
    runId: "run-many",
    maxIdleReconnects: 0,
    connectivity: fakeConnectivity(),
    request: async () => new Response(frame(1, "x".repeat(20 * 1024)), { status: 200, headers: { "content-type": "text/event-stream" } }),
  });
  assert.deepEqual(rejected, { kind: "invalid", lastSequence: 0 });
});

test("409 cursor後の再同期エラーは具体的な認可理由を失わない", async () => {
  for (const reason of ["unauthorized", "forbidden", "not_found", "identity_mismatch"]) {
    const observed = await observeAiRunEvents({
      runId: "run-reset",
      maxIdleReconnects: 1,
      connectivity: fakeConnectivity(),
      request: async () => new Response("", { status: 409 }),
      onCursorReset: async () => reason,
    });
    assert.deepEqual(observed, { kind: reason, lastSequence: 0 });
  }
});

test("SSE の通信が失敗しても同じ cursor で再接続し、本文の途中や frame の途中で切れても最後の cursor から続ける", async () => {
  const cases = [
    { name: "応答の前に失敗", first: async () => { throw new TypeError("Failed to fetch"); }, resumeCursor: 0 },
    { name: "本文の途中で切断", first: async () => cutAfter(ACCEPTED), resumeCursor: 1 },
    { name: "終端の frame の途中で終了", first: async () => sseResponse(ACCEPTED + COMPLETED.slice(0, 20)), resumeCursor: 1 },
    { name: "UTF-8 の途中で終了", first: async () => sseResponse(new Uint8Array([...new TextEncoder().encode(ACCEPTED), 0xe3, 0x81])), resumeCursor: 1 },
    { name: "502", first: async () => new Response("", { status: 502 }), resumeCursor: 0 },
    { name: "503", first: async () => new Response("", { status: 503 }), resumeCursor: 0 },
    { name: "504", first: async () => new Response("", { status: 504 }), resumeCursor: 0 },
    { name: "中断の合図なしの AbortError", first: async () => { throw new DOMException("aborted by agent", "AbortError"); }, resumeCursor: 0 },
  ];
  for (const { name, first, resumeCursor } of cases) {
    const cursors = [];
    const events = [];
    const observed = await observeAiRunEvents({
      runId: "run-1",
      connectivity: fakeConnectivity(),
      request: async (input) => {
        cursors.push(cursorOf(input));
        if (cursors.length === 1) return first();
        return sseResponse((cursorOf(input) === 0 ? ACCEPTED : "") + COMPLETED);
      },
      onEvent: (event) => events.push(event.sequence),
    });
    assert.deepEqual(observed, { kind: "terminal", lastSequence: 2 }, name);
    assert.deepEqual(cursors, [0, resumeCursor], name);
    assert.deepEqual(events, [1, 2], name);
  }
});

test("SSE の再接続は 250・500・1000・2000ms と待ち、新しいイベントが届くと待ちと上限の数を戻す", async () => {
  assert.deepEqual(AI_RUN_RETRY_BACKOFF_MS, [250, 500, 1000, 2000]);
  const connectivity = fakeConnectivity();
  let call = 0;
  const observed = await observeAiRunEvents({
    runId: "run-1",
    maxIdleReconnects: 3,
    connectivity,
    request: async () => {
      call += 1;
      if (call === 4) return sseResponse(ACCEPTED);
      return sseResponse("");
    },
  });
  assert.deepEqual(observed, { kind: "exhausted", lastSequence: 1 });
  assert.equal(call, 8);
  assert.deepEqual(connectivity.delays, [250, 500, 1000, 250, 500, 1000, 2000]);
});

test("SSE は実行が長くても既定で約3分は確認を続け、その間に終われば自動で終端を受け取る", async () => {
  assert.equal(AI_RUN_SSE_MAX_IDLE_RECONNECTS, 90);
  const connectivity = fakeConnectivity();
  let call = 0;
  const observed = await observeAiRunEvents({
    runId: "run-1",
    connectivity,
    request: async (input) => {
      call += 1;
      if (call < 60) return sseResponse(cursorOf(input) === 0 ? ACCEPTED : "");
      return sseResponse(COMPLETED);
    },
  });
  assert.deepEqual(observed, { kind: "terminal", lastSequence: 2 });
  const waitedMs = connectivity.delays.reduce((sum, delay) => sum + delay, 0);
  assert.ok(waitedMs > 3_000, `${waitedMs}ms`);

  const idle = fakeConnectivity();
  const exhausted = await observeAiRunEvents({ runId: "run-1", connectivity: idle, request: async () => sseResponse("") });
  assert.deepEqual(exhausted, { kind: "exhausted", lastSequence: 0 });
  const idleMs = idle.delays.reduce((sum, delay) => sum + delay, 0);
  assert.equal(idle.delays.length, AI_RUN_SSE_MAX_IDLE_RECONNECTS);
  assert.ok(idleMs >= 170_000 && idleMs <= 190_000, `${idleMs}ms`);
});

test("オフラインの間の通信の失敗は上限に数えず、戻ったら同じ cursor で再接続して終端を受け取る", async () => {
  let offline = true;
  const cursors = [];
  const connectivity = fakeConnectivity({ offline: () => offline });
  const observed = await observeAiRunEvents({
    runId: "run-1",
    maxIdleReconnects: 1,
    connectivity,
    request: async (input) => {
      cursors.push(cursorOf(input));
      if (cursors.length === 1) return sseResponse(ACCEPTED);
      if (cursors.length <= 6) {
        if (cursors.length === 6) offline = false;
        throw new TypeError("net::ERR_INTERNET_DISCONNECTED");
      }
      return sseResponse(COMPLETED);
    },
  });
  assert.deepEqual(observed, { kind: "terminal", lastSequence: 2 });
  assert.deepEqual(cursors, [0, 1, 1, 1, 1, 1, 1]);
});

test("オンラインのまま通信の失敗が続くと上限で exhausted になり、無限に再接続しない", async () => {
  let calls = 0;
  const observed = await observeAiRunEvents({
    runId: "run-1",
    maxIdleReconnects: 2,
    connectivity: fakeConnectivity(),
    request: async () => { calls += 1; throw new TypeError("Failed to fetch"); },
  });
  assert.deepEqual(observed, { kind: "exhausted", lastSequence: 0 });
  assert.equal(calls, 3);
});

test("切断の後の再接続でも 401・403・404 と不正な応答はすぐ止め、再接続しない", async () => {
  const cases = [
    [new Response("", { status: 401 }), "unauthorized"],
    [new Response(JSON.stringify({ error: { code: "RUN_ACCESS_DENIED" } }), { status: 403, headers: { "content-type": "application/json" } }), "forbidden"],
    [new Response("", { status: 404 }), "not_found"],
    [new Response("", { status: 400 }), "invalid"],
    [new Response("", { status: 500 }), "invalid"],
    [new Response("{}", { status: 200, headers: { "content-type": "application/json" } }), "invalid"],
    [sseResponse(sseFrame("run-other", 2, "completed", "succeeded")), "invalid"],
  ];
  for (const [second, kind] of cases) {
    let calls = 0;
    const observed = await observeAiRunEvents({
      runId: "run-1",
      connectivity: fakeConnectivity(),
      request: async () => {
        calls += 1;
        return calls === 1 ? cutAfter(ACCEPTED) : second;
      },
    });
    assert.deepEqual(observed, { kind, lastSequence: 1 }, kind);
    assert.equal(calls, 2, kind);
  }
});

test("409 で cursor を戻しても新しいイベントが届かないまま続けば、上限で exhausted にして GET を繰り返さない", async () => {
  let resets = 0;
  let calls = 0;
  const observed = await observeAiRunEvents({
    runId: "run-1",
    connectivity: fakeConnectivity(),
    request: async () => { calls += 1; return new Response("", { status: 409 }); },
    onCursorReset: async () => { resets += 1; return true; },
  });
  assert.deepEqual(observed, { kind: "exhausted", lastSequence: 0 });
  assert.equal(resets, AI_RUN_SSE_MAX_CURSOR_RESETS + 1);
  assert.equal(calls, AI_RUN_SSE_MAX_CURSOR_RESETS + 1);
});

test("409 の間に新しいイベントが届けば数え直し、合計が上限を超えても終端まで続ける", async () => {
  let resets = 0;
  let calls = 0;
  const observed = await observeAiRunEvents({
    runId: "run-1",
    connectivity: fakeConnectivity(),
    request: async () => {
      calls += 1;
      if (calls > 8) return sseResponse(COMPLETED);
      return calls % 2 === 1 ? new Response("", { status: 409 }) : sseResponse(ACCEPTED);
    },
    onCursorReset: async () => { resets += 1; return true; },
  });
  assert.deepEqual(observed, { kind: "terminal", lastSequence: 2 });
  assert.equal(resets, 4);
});

test("再接続の待ちや本文の読み取りを中断すると aborted で止まり、範囲外の上限は受け付けない", async () => {
  const controller = new AbortController();
  const observed = await observeAiRunEvents({
    runId: "run-1",
    signal: controller.signal,
    connectivity: { isOffline: () => false, waitForRetry: async () => { controller.abort(); } },
    request: async () => sseResponse(ACCEPTED),
  });
  assert.deepEqual(observed, { kind: "aborted", lastSequence: 1 });

  const reading = new AbortController();
  let calls = 0;
  const duringRead = await observeAiRunEvents({
    runId: "run-1",
    signal: reading.signal,
    connectivity: fakeConnectivity(),
    request: async (_input, init) => {
      calls += 1;
      let delivered = false;
      return new Response(new ReadableStream({
        pull(controller) {
          if (delivered) {
            reading.abort();
            init.signal.throwIfAborted();
          }
          delivered = true;
          controller.enqueue(new TextEncoder().encode(ACCEPTED));
        },
      }), { status: 200, headers: { "content-type": "text/event-stream" } });
    },
  });
  assert.equal(duringRead.kind, "aborted");
  assert.equal(calls, 1);

  for (const maxIdleReconnects of [-1, 1.5, AI_RUN_SSE_MAX_IDLE_RECONNECTS + 1]) {
    let calls = 0;
    const rejected = await observeAiRunEvents({
      runId: "run-1",
      maxIdleReconnects,
      connectivity: fakeConnectivity(),
      request: async () => { calls += 1; return sseResponse(""); },
    });
    assert.deepEqual(rejected, { kind: "invalid", lastSequence: 0 });
    assert.equal(calls, 0);
  }
});

test("詳細の GET は通信の失敗・502〜504・本文の途中の切断を unavailable にし、確認の GET はそれだけを上限まで取り直す", async () => {
  const runResponse = () => new Response(JSON.stringify({
    run_id: "run-1",
    organization_id: "garden-a",
    user_id: "user-a",
    feature_id: "mail",
    status: "succeeded",
    settlement_status: "settled",
    result: { reference: "artifact-1", content: "返信" },
    outcome: null,
    updated_at: updatedAt,
    input: null,
  }), { status: 200, headers: { "content-type": "application/json" } });
  const failing = async () => { throw new TypeError("Failed to fetch"); };
  assert.deepEqual(await fetchAiRun(failing, "run-1", "garden-a", "user-a"), { kind: "unavailable" });

  let calls = 0;
  const connectivity = fakeConnectivity();
  const recovered = await fetchAiRunRetryingUnavailable(async () => {
    calls += 1;
    if (calls === 1) throw new TypeError("Failed to fetch");
    if (calls === 2) return new Response("", { status: 502 });
    if (calls === 3) return cutAfter("{\"run_id\":");
    return runResponse();
  }, "run-1", "garden-a", "user-a", { connectivity });
  assert.equal(recovered.kind, "ready");
  assert.equal(calls, 4);
  assert.deepEqual(connectivity.delays, [250, 500, 1000]);

  let offline = true;
  calls = 0;
  const backOnline = await fetchAiRunRetryingUnavailable(async () => {
    calls += 1;
    if (calls === 8) offline = false;
    if (calls <= 8) throw new TypeError("net::ERR_INTERNET_DISCONNECTED");
    return runResponse();
  }, "run-1", "garden-a", "user-a", { connectivity: fakeConnectivity({ offline: () => offline }) });
  assert.equal(backOnline.kind, "ready");
  assert.equal(calls, 9);

  calls = 0;
  const gaveUp = await fetchAiRunRetryingUnavailable(async () => { calls += 1; throw new TypeError("Failed to fetch"); }, "run-1", "garden-a", "user-a", { connectivity: fakeConnectivity() });
  assert.deepEqual(gaveUp, { kind: "unavailable" });
  assert.equal(calls, AI_RUN_FETCH_MAX_RETRIES + 1);

  calls = 0;
  const denied = await fetchAiRunRetryingUnavailable(async () => { calls += 1; return new Response("", { status: 401 }); }, "run-1", "garden-a", "user-a", { connectivity: fakeConnectivity() });
  assert.deepEqual(denied, { kind: "unauthorized" });
  assert.equal(calls, 1);

  calls = 0;
  const broken = await fetchAiRunRetryingUnavailable(async () => { calls += 1; return new Response("", { status: 500 }); }, "run-1", "garden-a", "user-a", { connectivity: fakeConnectivity() });
  assert.deepEqual(broken, { kind: "invalid" });
  assert.equal(calls, 1);
});

test("期間はサーバーと同じく2000年以降の実在する日付で、開始日が終了日以前のときだけ問い合わせられる", () => {
  const base = { feature: null, from: null, to: null, archived: false };
  assert.equal(isAiRunHistoryPeriodValid(base), true);
  assert.equal(isAiRunHistoryPeriodValid({ ...base, from: "2026-10-01", to: "2026-10-01" }), true);
  assert.equal(isAiRunHistoryPeriodValid({ ...base, from: "2026-10-02", to: "2026-10-01" }), false);
  assert.equal(isAiRunHistoryPeriodValid({ ...base, from: "1999-12-31" }), false);
  assert.equal(isAiRunHistoryPeriodValid({ ...base, to: "0202-01-01" }), false);
  assert.equal(isAiRunHistoryPeriodValid({ ...base, from: "2026-02-30" }), false);
});

test("画面の期間（JSTの日付、両端を含む）は、JSTの0時のUTCで from 以上・to 未満の問い合わせになる", () => {
  assert.deepEqual(toAiRunHistoryQuery({ feature: "mail", from: "2026-10-01", to: "2026-10-31", archived: false }), {
    feature: "mail", from: "2026-09-30T15:00:00.000Z", to: "2026-10-31T15:00:00.000Z", archived: null,
  });
  assert.deepEqual(toAiRunHistoryQuery({ feature: null, from: null, to: "2026-12-31", archived: false }), {
    feature: null, from: null, to: "2026-12-31T15:00:00.000Z", archived: null,
  });
  assert.deepEqual(toAiRunHistoryQuery({ feature: null, from: null, to: null, archived: true }), {
    feature: null, from: null, to: null, archived: "true",
  });
});
