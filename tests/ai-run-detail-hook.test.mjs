import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
installMinDom();
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { useAiRunDetail } = await import("../apps/client/dist/types/app/ai-results/hooks.js");

const RUN_ID = "run-1";
const ORGANIZATION_ID = "garden-a";
const USER_ID = "user-a";

function runBody(status, settlementStatus = "not_started") {
  return new Response(JSON.stringify({
    run_id: RUN_ID,
    organization_id: ORGANIZATION_ID,
    feature_id: "mail",
    status,
    settlement_status: settlementStatus,
    result: null,
    outcome: null,
  }), { status: 200, headers: { "content-type": "application/json" } });
}

function sse(events) {
  const body = events.map(({ sequence, type, status }) => [
    `id: ${sequence}`,
    `event: ${type}`,
    `data: ${JSON.stringify({ runId: RUN_ID, sequence, type, status })}`,
    "",
    "",
  ].join("\n")).join("");
  return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
}

function stubFetch(routes) {
  const original = globalThis.fetch;
  const calls = { run: 0, events: 0 };
  globalThis.fetch = async (input) => {
    const url = new URL(String(input), "http://minori.invalid");
    if (url.pathname.endsWith("/events")) {
      calls.events += 1;
      return routes.events(calls.events);
    }
    calls.run += 1;
    return routes.run(calls.run);
  };
  return { calls, restore: () => { globalThis.fetch = original; } };
}

async function mountDetail() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  let detail = null;
  const report = (next) => { detail = next; };
  function Probe({ report: publish }) {
    publish(useAiRunDetail({ enabled: true, runId: RUN_ID, organizationId: ORGANIZATION_ID, userId: USER_ID }));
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

test("SSE の再接続が尽きたら、非終端の実行を observing: false で示す", async () => {
  const server = stubFetch({ run: () => runBody("running"), events: () => sse([]) });
  const view = await mountDetail();
  try {
    const observing = await waitUntil(view, (state) => state.kind === "ready");
    assert.equal(observing.observing, true);
    const ended = await waitUntil(view, (state) => state.kind === "ready" && !state.observing);
    assert.equal(ended.run.status, "running");
    assert.equal(ended.refreshing, false);
    assert.equal(server.calls.events, 4);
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
    const ended = await waitUntil(view, (state) => state.kind === "ready" && !state.observing);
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
    assert.equal(first.observing, false);
    await act(async () => { view.current().refresh(); });
    const refreshing = view.current().state;
    assert.equal(refreshing.kind, "ready");
    assert.equal(refreshing.refreshing, true);
    assert.equal(refreshing.run.settlementStatus, "reconciliation_pending");
    await act(async () => { releaseRefresh(); });
    const refreshed = await waitUntil(view, (state) => state.kind === "ready" && !state.refreshing);
    assert.equal(refreshed.run.settlementStatus, "settled");
    assert.equal(server.calls.events, 0);
  } finally {
    await view.unmount();
    server.restore();
  }
});
