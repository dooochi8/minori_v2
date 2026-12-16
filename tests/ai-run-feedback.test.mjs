import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { MinEvent, findAll, installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
register(new URL("./helpers/ignore-css.mjs", import.meta.url));
installMinDom();

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { QUALITY_IMPROVEMENT_CONSENT_VERSION } = await import("../packages/contracts/dist/index.js");
const { provideRunResult, sendRunFeedback } = await import("../apps/client/dist/types/app/ai-results/feedback.js");
const { RunFeedback } = await import("../apps/client/dist/types/app/ai-results/feedback-panel.js");

const RESULT_TEXT = JSON.stringify({ subject: "運動会のお知らせ", body: "園児の名前を含む本文" });

function json(body, status) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function consentRecord(id, runId, withdrawnAt = null) {
  return {
    id, purpose: "quality_improvement", actor_user_id: "user-a", resource_scope: runId,
    consent_version: QUALITY_IMPROVEMENT_CONSENT_VERSION, recorded_at: "2026-12-16T00:00:00.000Z", withdrawn_at: withdrawnAt,
  };
}

const CONSENT_REJECTIONS = { 404: "RUN_NOT_FOUND", 409: "CONSENT_VERSION_OUTDATED", 403: "CONSENT_REQUIRED" };

function fakeServer({ feedbackStatus = 201, consentStatus = 201, listed = [], withdrawStatus = 200, listStatus = 200, provideStatus = feedbackStatus } = {}) {
  const all = [];
  const request = async (input, init = {}) => {
    const path = String(input);
    const body = init.body === undefined ? undefined : JSON.parse(init.body);
    all.push({ path, method: init.method, headers: init.headers, body });
    if (path === "/api/v1/consents" && init.method === "GET") return json({ consents: listed }, listStatus);
    if (path === "/api/v1/consents") {
      return consentStatus === 201
        ? json(consentRecord("consent-1", body.resource_scope), 201)
        : json({ code: CONSENT_REJECTIONS[consentStatus] ?? "X", message: "x" }, consentStatus);
    }
    if (path === "/api/v1/consents/consent-1/withdraw") {
      if (withdrawStatus !== 200) return json({ code: "X", message: "x" }, withdrawStatus);
      return json(consentRecord("consent-1", "run-1", "2026-12-16T01:00:00.000Z"), 200);
    }
    if (path === "/api/v1/feedback") {
      const status = body.consent_id === undefined ? feedbackStatus : provideStatus;
      return status === 201
        ? json({ feedback_id: "feedback-1", consent_id: body.consent_id ?? null }, 201)
        : json({ code: status === 409 ? "FEEDBACK_SNAPSHOT_UNAVAILABLE" : "X", message: "x" }, status);
    }
    return json({}, 404);
  };
  return {
    request,
    get calls() { return all.filter(({ method }) => method !== "GET"); },
    get reads() { return all.filter(({ method }) => method === "GET"); },
  };
}

test("評価だけを送るときは run_id と rating だけを送り、本文を含めない", async () => {
  const server = fakeServer();
  assert.deepEqual(await sendRunFeedback(server.request, "run-1", -1), { kind: "sent", consentId: null });
  assert.equal(server.calls.length, 1);
  const [call] = server.calls;
  assert.equal(call.path, "/api/v1/feedback");
  assert.equal(call.method, "POST");
  assert.match(call.headers["idempotency-key"], /^[0-9a-f-]{36}$/u);
  assert.deepEqual(call.body, { run_id: "run-1", rating: -1 });
});

test("本文の提供は、その結果への品質改善の同意を記録してから、同意IDつきで低評価を送る", async () => {
  const server = fakeServer();
  assert.deepEqual(await provideRunResult(server.request, "run-1"), { kind: "provided", consentId: "consent-1" });
  assert.deepEqual(server.calls.map(({ path, body }) => [path, body]), [
    ["/api/v1/consents", { purpose: "quality_improvement", resource_scope: "run-1", consent_version: QUALITY_IMPROVEMENT_CONSENT_VERSION }],
    ["/api/v1/feedback", { run_id: "run-1", rating: -1, consent_id: "consent-1" }],
  ]);
});

test("失敗はログイン切れ・見つからない・提供できない・接続できないに分けて返す", async () => {
  assert.deepEqual(await sendRunFeedback(fakeServer({ feedbackStatus: 401 }).request, "run-1", 1), { kind: "unauthorized" });
  assert.deepEqual(await sendRunFeedback(fakeServer({ feedbackStatus: 404 }).request, "run-1", 1), { kind: "not_found" });
  assert.deepEqual(await sendRunFeedback(fakeServer({ feedbackStatus: 503 }).request, "run-1", 1), { kind: "unavailable" });
  assert.deepEqual(await provideRunResult(fakeServer({ feedbackStatus: 409 }).request, "run-1"), { kind: "snapshot_unavailable" });
  const refused = fakeServer({ consentStatus: 404 });
  assert.deepEqual(await provideRunResult(refused.request, "run-1"), { kind: "not_found" });
  assert.equal(refused.calls.length, 1, "同意が記録できなければ評価を送らない");
  assert.deepEqual(await provideRunResult(fakeServer({ consentStatus: 409 }).request, "run-1"), { kind: "consent_outdated" });
  assert.deepEqual(await provideRunResult(fakeServer({ consentStatus: 403 }).request, "run-1"), { kind: "consent_required" });
  assert.deepEqual(
    await sendRunFeedback(async () => json({ code: "CONSENT_REQUIRED", message: "x" }, 403), "run-1", 1),
    { kind: "consent_required" },
  );
  assert.deepEqual(
    await sendRunFeedback(async () => json({ code: "UNTRUSTED_ORIGIN", message: "x" }, 403), "run-1", 1),
    { kind: "unavailable" },
  );
  assert.deepEqual(await sendRunFeedback(async () => { throw new TypeError("offline"); }, "run-1", 1), { kind: "unavailable" });
});

test("同意を記録したあとで評価を送れなかったときは、その同意を取り消して残さない", async () => {
  const server = fakeServer({ feedbackStatus: 503 });
  assert.deepEqual(await provideRunResult(server.request, "run-1"), { kind: "unavailable" });
  assert.deepEqual(server.calls.map(({ path }) => path), [
    "/api/v1/consents",
    "/api/v1/feedback",
    "/api/v1/consents/consent-1/withdraw",
  ]);
});

async function mount(props) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(createElement(RunFeedback, props)); });
  return {
    container,
    text: () => container.textContent,
    click: async (label) => {
      const [button] = findAll(container, (node) => node.tagName === "BUTTON" && node.textContent === label);
      assert.ok(button, `${label} のボタンがない`);
      await act(async () => { button.dispatchEvent(new MinEvent("click", { bubbles: true })); });
      await act(async () => {});
    },
    buttons: () => findAll(container, (node) => node.tagName === "BUTTON").map((node) => node.textContent),
    unmount: () => act(() => root.unmount()),
  };
}

test("役に立ったと評価すると本文を見せず、提供の誘いも出さない", async () => {
  const server = fakeServer();
  const view = await mount({ runId: "run-1", featureId: "mail", textContent: RESULT_TEXT, request: server.request });
  try {
    assert.match(view.text(), /評価だけでは、結果の本文は送りません。/u);
    await view.click("役に立った");
    assert.match(view.text(), /評価を送りました/u);
    assert.doesNotMatch(view.text(), /本文を提供しますか|運動会のお知らせ/u);
    assert.deepEqual(server.calls.map(({ body }) => body), [{ run_id: "run-1", rating: 1 }]);
  } finally {
    await view.unmount();
  }
});

test("よくなかったと評価したときだけ提供する本文を見せ、提供・取り消しを選べる", async () => {
  const server = fakeServer();
  const view = await mount({ runId: "run-1", featureId: "mail", textContent: RESULT_TEXT, request: server.request });
  try {
    await view.click("よくなかった");
    assert.match(view.text(), /改善のために本文を提供しますか（任意）/u);
    assert.match(view.text(), /運動会のお知らせ/u, "提供する本文をその場で見せる");
    assert.deepEqual(server.calls.map(({ body }) => body), [{ run_id: "run-1", rating: -1 }], "評価の時点では本文を送らない");

    assert.equal(document.activeElement?.textContent, "この本文を提供する", "提供の誘いへ焦点を移す");
    assert.match(view.text(), /提供から90日で自動で削除/u);

    await view.click("この本文を提供する");
    assert.match(view.text(), /評価と本文を提供しました/u);
    assert.equal(document.activeElement?.textContent, "提供を取り消す");
    assert.deepEqual(view.buttons(), ["提供を取り消す"], "提供中は評価を変えさせず、取り消しだけを出す");
    assert.deepEqual(server.calls.slice(1).map(({ path }) => path), ["/api/v1/consents", "/api/v1/feedback"]);

    await view.click("提供を取り消す");
    assert.match(view.text(), /提供を取り消しました。提供した本文の写しは削除しました。/u);
    assert.equal(server.calls.at(-1).path, "/api/v1/consents/consent-1/withdraw");
    assert.deepEqual(view.buttons(), ["役に立った", "よくなかった"], "取り消したあとは評価を選び直せる");
  } finally {
    await view.unmount();
  }
});

test("同意を取り消せなかったときは、残った同意を提供中として出し、取り消しを選べるようにする", async () => {
  const server = fakeServer({ provideStatus: 503, withdrawStatus: 503 });
  assert.deepEqual(await provideRunResult(server.request, "run-1"), { kind: "consent_left", consentId: "consent-1", failure: "unavailable" });
  const view = await mount({ runId: "run-1", featureId: "mail", textContent: RESULT_TEXT, request: server.request });
  try {
    await view.click("よくなかった");
    await view.click("この本文を提供する");
    assert.match(view.text(), /送れませんでした/u);
    assert.match(view.text(), /この結果の本文の提供に同意しています。/u);
    assert.deepEqual(view.buttons(), ["提供を取り消す"]);
  } finally {
    await view.unmount();
  }
});

test("提供の状態を読めないときは、そのことを出して評価は選べるままにする", async () => {
  const server = fakeServer({ listStatus: 503 });
  const view = await mount({ runId: "run-1", featureId: "mail", textContent: RESULT_TEXT, request: server.request });
  try {
    await act(async () => {});
    assert.match(view.text(), /前に本文を提供したかどうかを確認できませんでした。/u);
    assert.deepEqual(view.buttons(), ["役に立った", "よくなかった"]);
  } finally {
    await view.unmount();
  }
});

test("前に提供した結果を開き直すと、提供中と表示して取り消せる", async () => {
  const server = fakeServer({ listed: [consentRecord("consent-0", "run-1", "2026-12-15T00:00:00.000Z"), consentRecord("consent-1", "run-1"), consentRecord("consent-9", "run-9")] });
  const view = await mount({ runId: "run-1", featureId: "mail", textContent: RESULT_TEXT, request: server.request });
  try {
    await act(async () => {});
    assert.match(view.text(), /この結果の本文の提供に同意しています。/u);
    assert.deepEqual(view.buttons(), ["提供を取り消す"]);
    await view.click("提供を取り消す");
    assert.equal(server.calls.at(-1).path, "/api/v1/consents/consent-1/withdraw");
    assert.match(view.text(), /提供を取り消しました/u);
  } finally {
    await view.unmount();
  }
  const fresh = fakeServer({ listed: [consentRecord("consent-9", "run-9")] });
  const other = await mount({ runId: "run-1", featureId: "mail", textContent: RESULT_TEXT, request: fresh.request });
  try {
    await act(async () => {});
    assert.deepEqual(other.buttons(), ["役に立った", "よくなかった"], "ほかの結果への提供は、この結果の提供中にしない");
  } finally {
    await other.unmount();
  }
  const image = fakeServer({ listed: [consentRecord("consent-1", "run-1")] });
  const imageView = await mount({ runId: "run-1", featureId: "nurie", textContent: null, request: image.request });
  try {
    assert.equal(image.reads.length, 0, "画像の結果では提供の状態を読みに行かない");
  } finally {
    await imageView.unmount();
  }
});

test("画像の結果は低評価でも本文の提供を求めず、送れないときは理由を出す", async () => {
  const view = await mount({ runId: "run-1", featureId: "nurie", textContent: null, request: fakeServer().request });
  try {
    await view.click("よくなかった");
    assert.match(view.text(), /評価を送りました/u);
    assert.doesNotMatch(view.text(), /本文を提供しますか/u);
    assert.ok(!view.buttons().includes("この本文を提供する"));
  } finally {
    await view.unmount();
  }
  const failing = await mount({ runId: "run-1", featureId: "mail", textContent: RESULT_TEXT, request: fakeServer({ feedbackStatus: 503 }).request });
  try {
    await failing.click("役に立った");
    assert.match(failing.text(), /送れませんでした。接続を確認して、もう一度お試しください。/u);
    assert.doesNotMatch(failing.text(), /評価を送りました/u);
  } finally {
    await failing.unmount();
  }
});
