import assert from "node:assert/strict";
import test from "node:test";

import {
  AI_RUN_HISTORY_LIMIT,
  fetchAiRun,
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
  assert.deepEqual(parseAiRunHistoryResponse(page, "garden-a", "user-a"), page);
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
  assert.deepEqual(parseAiRunHistoryResponse(named, "garden-a", "user-a"), named);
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
    maxReconnects: 2,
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
    maxReconnects: 0,
    request: async () => new Response(coalesced, { status: 200, headers: { "content-type": "text/event-stream" } }),
    onEvent: () => { events += 1; },
  });
  assert.deepEqual(accepted, { kind: "exhausted", lastSequence: 220 });
  assert.equal(events, 220);

  const rejected = await observeAiRunEvents({
    runId: "run-many",
    maxReconnects: 0,
    request: async () => new Response(frame(1, "x".repeat(20 * 1024)), { status: 200, headers: { "content-type": "text/event-stream" } }),
  });
  assert.deepEqual(rejected, { kind: "invalid", lastSequence: 0 });
});

test("409 cursor後の再同期エラーは具体的な認可理由を失わない", async () => {
  for (const reason of ["unauthorized", "forbidden", "not_found", "identity_mismatch"]) {
    const observed = await observeAiRunEvents({
      runId: "run-reset",
      maxReconnects: 1,
      request: async () => new Response("", { status: 409 }),
      onCursorReset: async () => reason,
    });
    assert.deepEqual(observed, { kind: reason, lastSequence: 0 });
  }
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
