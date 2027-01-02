import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
installMinDom();
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { useAiRunDetail } = await import("../apps/client/dist/types/app/ai-results/hooks.js");
const { AI_RUN_FETCH_MAX_RETRIES, AI_RUN_SSE_MAX_IDLE_RECONNECTS } = await import("../apps/client/dist/types/app/ai-results/model.js");

const RUN_ID = "run-1";
const ORGANIZATION_ID = "garden-a";
const USER_ID = "user-a";

function runBody(status, settlementStatus = "not_started", updatedAt = "2026-12-13T05:13:00.000Z", userId = USER_ID) {
  return new Response(JSON.stringify({
    run_id: RUN_ID,
    organization_id: ORGANIZATION_ID,
    user_id: userId,
    feature_id: "mail",
    status,
    settlement_status: settlementStatus,
    result: null,
    outcome: null,
    updated_at: updatedAt,
    input: { reply_points: "雨天時は園内で過ごす。" },
  }), { status: 200, headers: { "content-type": "application/json" } });
}

function succeededBody() {
  return new Response(JSON.stringify({
    run_id: RUN_ID,
    organization_id: ORGANIZATION_ID,
    user_id: USER_ID,
    feature_id: "mail",
    status: "succeeded",
    settlement_status: "settled",
    result: { reference: "artifact-1", content: "雨天時は園内で過ごします。" },
    outcome: null,
    updated_at: "2026-12-13T05:14:00.000Z",
    input: { reply_points: "雨天時は園内で過ごす。" },
  }), { status: 200, headers: { "content-type": "application/json" } });
}

function sseText(events) {
  return events.map(({ sequence, type, status }) => [
    `id: ${sequence}`,
    `event: ${type}`,
    `data: ${JSON.stringify({ runId: RUN_ID, sequence, type, status })}`,
    "",
    "",
  ].join("\n")).join("");
}

function sse(events) {
  return new Response(sseText(events), { status: 200, headers: { "content-type": "text/event-stream" } });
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

function stubFetch(routes) {
  const original = globalThis.fetch;
  const calls = { run: 0, events: 0, cursors: [] };
  globalThis.fetch = async (input) => {
    const url = new URL(String(input), "http://minori.invalid");
    if (url.pathname.endsWith("/events")) {
      calls.events += 1;
      calls.cursors.push(Number(url.searchParams.get("cursor")));
      return routes.events(calls.events);
    }
    calls.run += 1;
    return routes.run(calls.run);
  };
  return { calls, restore: () => { globalThis.fetch = original; } };
}

const instantRetry = { isOffline: () => false, waitForRetry: async () => undefined };

async function mountDetail(extra = {}) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  let detail = null;
  const report = (next) => { detail = next; };
  function Probe({ report: publish }) {
    publish(useAiRunDetail({ enabled: true, runId: RUN_ID, organizationId: ORGANIZATION_ID, userId: USER_ID, connectivity: instantRetry, ...extra }));
    return null;
  }
  await act(async () => { root.render(createElement(Probe, { report })); });
  return {
    current: () => detail,
    async unmount() {
      await act(async () => { root.unmount(); });
      container.remove();
    },
  };
}

async function waitUntil(view, predicate, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate(view.current().state)) {
    assert.ok(Date.now() < deadline, `状態が期待に届かない: ${JSON.stringify(view.current().state)}`);
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });
  }
  return view.current().state;
}

test("応答の本人が今の本人と違えば、結果を出さず identity_mismatch にして観測しない", async () => {
  const server = stubFetch({ run: () => runBody("succeeded", "settled", undefined, "user-b"), events: () => sse([]) });
  const view = await mountDetail();
  try {
    const state = await waitUntil(view, (current) => current.kind !== "loading");
    assert.deepEqual(state, { kind: "error", reason: "identity_mismatch" });
    assert.equal(server.calls.events, 0);
  } finally {
    await view.unmount();
    server.restore();
  }
});

test("SSE の再接続が尽きたら、確認の GET を1回してから非終端の実行を見張りの止まった状態で示す", async () => {
  const server = stubFetch({ run: () => runBody("running"), events: () => sse([]) });
  const view = await mountDetail();
  try {
    const ended = await waitUntil(view, (state) => state.kind === "ready" && state.activity !== "observing");
    assert.equal(ended.run.status, "running");
    assert.equal(ended.activity, "idle");
    assert.equal(server.calls.events, AI_RUN_SSE_MAX_IDLE_RECONNECTS + 1);
    assert.equal(server.calls.run, 2);
  } finally {
    await view.unmount();
    server.restore();
  }
});

test("再接続が尽きた時点で実行が終わっていれば、確認の GET で結果を自動で出す", async () => {
  const server = stubFetch({
    run: (call) => call === 1 ? runBody("running") : succeededBody(),
    events: () => sse([]),
  });
  const view = await mountDetail();
  try {
    await waitUntil(view, (state) => state.kind === "ready");
    const ended = await waitUntil(view, (state) => state.kind === "ready" && state.activity !== "observing");
    assert.equal(ended.run.status, "succeeded");
    assert.equal(ended.run.result.content, "雨天時は園内で過ごします。");
  } finally {
    await view.unmount();
    server.restore();
  }
});

test("SSE が本文の途中で切れても、最後の cursor で再接続して結果を自動で出す", async () => {
  const server = stubFetch({
    run: (call) => call === 1 ? runBody("running") : succeededBody(),
    events: (call) => call === 1
      ? cutAfter(sseText([{ sequence: 1, type: "status", status: "running" }]))
      : sse([{ sequence: 2, type: "completed", status: "succeeded" }]),
  });
  const view = await mountDetail();
  try {
    const ended = await waitUntil(view, (state) => state.kind === "ready" && state.run.status === "succeeded");
    assert.equal(ended.activity, "idle");
    assert.equal(ended.run.result.content, "雨天時は園内で過ごします。");
    assert.deepEqual(server.calls.cursors, [0, 1]);
    assert.equal(server.calls.run, 2);
  } finally {
    await view.unmount();
    server.restore();
  }
});

test("オフラインの間は確認を諦めず、戻ったら同じ cursor で再接続して結果を出す", async () => {
  let offline = false;
  const server = stubFetch({
    run: (call) => call === 1 ? runBody("running") : succeededBody(),
    events: (call) => {
      if (call === 1) {
        offline = true;
        return sse([{ sequence: 1, type: "status", status: "running" }]);
      }
      if (call < 150) throw new TypeError("net::ERR_INTERNET_DISCONNECTED");
      offline = false;
      return sse([{ sequence: 2, type: "completed", status: "succeeded" }]);
    },
  });
  const view = await mountDetail({ connectivity: { isOffline: () => offline, waitForRetry: instantRetry.waitForRetry } });
  try {
    const ended = await waitUntil(view, (state) => state.kind === "ready" && state.run.status === "succeeded");
    assert.equal(ended.activity, "idle");
    assert.equal(server.calls.events, 150);
    assert.ok(server.calls.cursors.slice(1).every((cursor) => cursor === 1));
  } finally {
    await view.unmount();
    server.restore();
  }
});

test("再接続が尽きた後の確認の GET が通信の失敗でも、表示中の実行を残して見張りの止まった状態にする", async () => {
  const server = stubFetch({
    run: (call) => {
      if (call === 1) return runBody("running");
      if (call === 2) throw new DOMException("aborted by agent", "AbortError");
      throw new TypeError("Failed to fetch");
    },
    events: () => new Response("", { status: 503 }),
  });
  const view = await mountDetail();
  try {
    const ended = await waitUntil(view, (state) => state.kind !== "loading" && !(state.kind === "ready" && state.activity === "observing"));
    assert.equal(ended.kind, "ready");
    assert.equal(ended.run.status, "running");
    assert.equal(server.calls.events, AI_RUN_SSE_MAX_IDLE_RECONNECTS + 1);
    assert.equal(server.calls.run, 1 + AI_RUN_FETCH_MAX_RETRIES + 1);
  } finally {
    await view.unmount();
    server.restore();
  }
});

test("途中経過に知らない状態か種類が来たら、実行をエラーに変えず、1回だけ取り直して示す", async () => {
  for (const unknown of [{ status: "value-from-a-newer-release" }, { type: "value-from-a-newer-release" }]) {
    for (const [latest, expected] of [[() => runBody("running"), { status: "running", activity: "idle" }], [succeededBody, { status: "succeeded", activity: "idle" }]]) {
      const server = stubFetch({
        run: (call) => call === 1 ? runBody("running") : latest(),
        events: () => sse([{ sequence: 1, type: "progress", status: "running", ...unknown }]),
      });
      const view = await mountDetail();
      try {
        const ended = await waitUntil(view, (state) => state.kind !== "loading" && !(state.kind === "ready" && state.activity === "observing"));
        assert.equal(ended.kind, "ready", JSON.stringify(ended));
        assert.deepEqual({ status: ended.run.status, activity: ended.activity }, expected);
        assert.deepEqual([server.calls.events, server.calls.run], [1, 2]);
      } finally {
        await view.unmount();
        server.restore();
      }
    }
  }
});

test("409 の後の確認の GET が通信の失敗でも、表示中の実行を残して見張りの止まった状態にする", async () => {
  const server = stubFetch({
    run: (call) => {
      if (call === 1) return runBody("running");
      throw new TypeError("Failed to fetch");
    },
    events: () => new Response("", { status: 409 }),
  });
  const view = await mountDetail();
  try {
    const ended = await waitUntil(view, (state) => state.kind !== "loading" && !(state.kind === "ready" && state.activity === "observing"));
    assert.equal(ended.kind, "ready");
    assert.equal(ended.run.status, "running");
    assert.equal(server.calls.events, 1);
  } finally {
    await view.unmount();
    server.restore();
  }
});

test("409 や観測の終わりの後の確認の GET が 401 なら、エラーにしてログインの確認を1回だけ呼ぶ", async () => {
  const endings = [
    ["409", () => new Response("", { status: 409 })],
    ["終端", () => sse([{ sequence: 1, type: "completed", status: "succeeded" }])],
    ["上限", () => sse([])],
  ];
  for (const [name, events] of endings) {
    let unauthorized = 0;
    const server = stubFetch({ run: (call) => call === 1 ? runBody("running") : new Response("", { status: 401 }), events });
    const view = await mountDetail({ onUnauthorized: () => { unauthorized += 1; } });
    try {
      const state = await waitUntil(view, (current) => current.kind === "error");
      assert.deepEqual(state, { kind: "error", reason: "unauthorized" }, name);
      assert.equal(unauthorized, 1, name);
      assert.equal(server.calls.run, 2, name);
    } finally {
      await view.unmount();
      server.restore();
    }
  }
});

test("観測の終わりの確認の GET が恒久的な失敗なら、エラーにして隠さない", async () => {
  const server = stubFetch({ run: (call) => call === 1 ? runBody("running") : new Response("", { status: 500 }), events: () => sse([]) });
  const view = await mountDetail();
  try {
    const state = await waitUntil(view, (current) => current.kind === "error");
    assert.deepEqual(state, { kind: "error", reason: "invalid" });
  } finally {
    await view.unmount();
    server.restore();
  }
});

test("画面を閉じたら、観測中の再接続と GET をそれ以上送らない", async () => {
  let releaseWait = () => undefined;
  const waiting = {
    isOffline: () => false,
    waitForRetry: (_delayMs, signal) => new Promise((resolve) => {
      releaseWait = resolve;
      signal?.addEventListener("abort", resolve, { once: true });
    }),
  };
  const server = stubFetch({ run: () => runBody("running"), events: () => sse([]) });
  const view = await mountDetail({ connectivity: waiting });
  try {
    await waitUntil(view, (state) => state.kind === "ready" && server.calls.events === 1);
  } finally {
    await view.unmount();
  }
  releaseWait();
  await new Promise((resolve) => { setTimeout(resolve, 50); });
  assert.equal(server.calls.events, 1);
  assert.equal(server.calls.run, 1);
  server.restore();
});

test("切断の後の再接続が 401 なら、すぐ止めて未認証として知らせる", async () => {
  let unauthorized = 0;
  const server = stubFetch({
    run: () => runBody("running"),
    events: (call) => call === 1
      ? cutAfter(sseText([{ sequence: 1, type: "status", status: "running" }]))
      : new Response("", { status: 401 }),
  });
  const view = await mountDetail({ onUnauthorized: () => { unauthorized += 1; } });
  try {
    const state = await waitUntil(view, (current) => current.kind === "error");
    assert.deepEqual(state, { kind: "error", reason: "unauthorized" });
    assert.equal(unauthorized, 1);
    assert.equal(server.calls.events, 2);
    assert.equal(server.calls.run, 1);
  } finally {
    await view.unmount();
    server.restore();
  }
});

test("終端の後の確認の GET が通信の失敗なら取り直し、結果を出す", async () => {
  const server = stubFetch({
    run: (call) => {
      if (call === 1) return runBody("running");
      if (call === 2) throw new TypeError("Failed to fetch");
      return succeededBody();
    },
    events: () => sse([{ sequence: 1, type: "completed", status: "succeeded" }]),
  });
  const view = await mountDetail();
  try {
    const ended = await waitUntil(view, (state) => state.kind === "ready" && state.run.status === "succeeded");
    assert.equal(ended.activity, "idle");
    assert.equal(server.calls.run, 3);
  } finally {
    await view.unmount();
    server.restore();
  }
});

test("終端イベントの後の再取得がまだ非終端を返しても、観測中のまま止まらない", async () => {
  const server = stubFetch({
    run: () => runBody("running"),
    events: () => sse([{ sequence: 1, type: "completed", status: "succeeded" }]),
  });
  const view = await mountDetail();
  try {
    await waitUntil(view, (state) => state.kind === "ready");
    const ended = await waitUntil(view, (state) => state.kind === "ready" && state.activity !== "observing");
    assert.equal(ended.run.status, "running");
    assert.equal(server.calls.run, 2);
  } finally {
    await view.unmount();
    server.restore();
  }
});

test("表示中の再取得は前の実行を残して取得中を示し、取得後に新しい状態へ替える", async () => {
  let releaseRefresh = () => undefined;
  const server = stubFetch({
    run: (call) => {
      if (call === 1) return runBody("succeeded", "reconciliation_pending");
      return new Promise((resolve) => { releaseRefresh = () => resolve(runBody("succeeded", "settled")); });
    },
    events: () => sse([]),
  });
  const view = await mountDetail();
  try {
    const first = await waitUntil(view, (state) => state.kind === "ready");
    assert.equal(first.activity, "idle");
    await act(async () => { view.current().refresh(); });
    const refreshing = view.current().state;
    assert.equal(refreshing.kind, "ready");
    assert.equal(refreshing.activity, "refreshing");
    assert.equal(refreshing.run.settlementStatus, "reconciliation_pending");
    await act(async () => { releaseRefresh(); });
    const refreshed = await waitUntil(view, (state) => state.kind === "ready" && state.activity !== "refreshing");
    assert.equal(refreshed.run.settlementStatus, "settled");
    assert.equal(server.calls.events, 0);
  } finally {
    await view.unmount();
    server.restore();
  }
});

test("観測中の状態イベントでは更新日時と入力を保ち、終端後の再取得で新しい更新日時へ替える", async () => {
  let releaseEvents = () => undefined;
  const events = sse([
    { sequence: 1, type: "status", status: "running" },
    { sequence: 2, type: "failed", status: "failed" },
  ]);
  const server = stubFetch({
    run: (call) => call === 1 ? runBody("queued") : runBody("failed", "not_started", "2026-12-13T05:14:00.000Z"),
    events: () => new Promise((resolve) => { releaseEvents = () => resolve(events); }),
  });
  const view = await mountDetail();
  try {
    const first = await waitUntil(view, (state) => state.kind === "ready");
    assert.deepEqual(first.detail, { updatedAt: "2026-12-13T05:13:00.000Z", input: { reply_points: "雨天時は園内で過ごす。" } });
    releaseEvents();
    const ended = await waitUntil(view, (state) => state.kind === "ready" && state.run.status === "failed");
    assert.deepEqual(ended.detail, { updatedAt: "2026-12-13T05:14:00.000Z", input: { reply_points: "雨天時は園内で過ごす。" } });
    assert.equal(server.calls.run, 2);
  } finally {
    await view.unmount();
    server.restore();
  }
});
