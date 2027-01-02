import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";
import { createContext, runInContext } from "node:vm";

import { IOS_WEBVIEW_BRIDGE_SOURCE } from "../scripts/verify-app-ios-bridge.mjs";
import { installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
const window = installMinDom();
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const platform = "../apps/client/dist/types/app/platform";
const { scheduleAfter, waitFor } = await import(`${platform}/scheduler.js`);
const { browserConnectivity } = await import(`${platform}/network.js`);
const { isInsideNativeApp } = await import(`${platform}/native-app.js`);
const { runFrames } = await import(`${platform}/frame-loop.js`);
const { useLatest } = await import(`${platform}/use-latest.js`);
const { useBeforeUnloadPrompt } = await import(`${platform}/use-before-unload-prompt.js`);
const { useModalDialog } = await import(`${platform}/use-modal-dialog.js`);
const { createAbortScope, useAbortScope } = await import(`${platform}/use-abort-scope.js`);
const { useKeyedSubscription, useKeyedLayoutSubscription } = await import(`${platform}/use-keyed-subscription.js`);
const { useFocusOnChange } = await import(`${platform}/use-focus-on-change.js`);
const { useRevealOnMount } = await import(`${platform}/use-reveal-on-mount.js`);
const { useScheduledTask } = await import(`${platform}/use-scheduled-task.js`);
const { createObjectUrlRegistry, useObjectUrls } = await import(`${platform}/use-object-urls.js`);
const { useIsMounted } = await import(`${platform}/use-is-mounted.js`);
const { useCommittedValue } = await import(`${platform}/use-committed-value.js`);
const { useUnmount } = await import(`${platform}/use-unmount.js`);
const { useHandlerState } = await import(`${platform}/use-handler-state.js`);
const { webStorage } = await import(`${platform}/web-storage.js`);
const { postAuth, getSameOriginFile } = await import(`${platform}/api-client.js`);
const { StoredDatasetScript, storedDatasetScriptSource } = await import(`${platform}/stored-dataset-script.js`);
const { renderToStaticMarkup } = await import("../apps/client/node_modules/react-dom/server.node.js");

function mount(render) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  return {
    async update(props) {
      await act(async () => { root.render(createElement(render, props)); });
    },
    async unmount() {
      await act(async () => { root.unmount(); });
      container.remove();
    },
  };
}

function recordWindowListeners() {
  const listeners = new Map();
  window.addEventListener = (type, listener) => {
    listeners.set(type, [...(listeners.get(type) ?? []), listener]);
  };
  window.removeEventListener = (type, listener) => {
    listeners.set(type, (listeners.get(type) ?? []).filter((item) => item !== listener));
  };
  return listeners;
}

test("scheduleAfterは指定時間後に一度だけ実行し、取消後は実行しない", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls = [];
  scheduleAfter(500, () => calls.push("ran"));
  const cancel = scheduleAfter(500, () => calls.push("cancelled"));
  cancel();
  t.mock.timers.tick(499);
  assert.deepEqual(calls, []);
  t.mock.timers.tick(1);
  assert.deepEqual(calls, ["ran"]);
  t.mock.timers.tick(1000);
  assert.deepEqual(calls, ["ran"]);
});

test("waitForは時間経過でtrue、中断でfalseを返し、中断済みなら待たない", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const elapsed = waitFor(200);
  t.mock.timers.tick(200);
  assert.equal(await elapsed, true);

  const controller = new AbortController();
  const aborted = waitFor(200, controller.signal);
  controller.abort();
  assert.equal(await aborted, false);

  assert.equal(await waitFor(200, AbortSignal.abort()), false);
});

function manualFrames() {
  const pending = new Map();
  let handles = 0;
  return {
    pending,
    clock: {
      request: (onFrame) => {
        handles += 1;
        pending.set(handles, onFrame);
        return handles;
      },
      cancel: (handle) => { pending.delete(handle); },
    },
    advanceTo(now) {
      const frames = [...pending.values()];
      pending.clear();
      for (const onFrame of frames) onFrame(now);
    },
  };
}

test("runFramesは最初のコマを0として経過時間を渡し、stopで次のコマを頼まない", () => {
  const frames = manualFrames();
  const elapsed = [];
  runFrames((ms) => {
    elapsed.push(ms);
    return ms < 32 ? "continue" : "stop";
  }, frames.clock);
  for (const now of [1000, 1016, 1032, 1048]) frames.advanceTo(now);
  assert.deepEqual(elapsed, [0, 16, 32]);
  assert.equal(frames.pending.size, 0);
});

test("runFramesは取り消すと次のコマを呼ばず、コマの途中の取り消しでも続けない", () => {
  const between = manualFrames();
  let calls = 0;
  const cancel = runFrames(() => { calls += 1; return "continue"; }, between.clock);
  between.advanceTo(0);
  cancel();
  between.advanceTo(16);
  assert.equal(calls, 1);

  const during = manualFrames();
  const cancelDuring = runFrames(() => { cancelDuring(); return "continue"; }, during.clock);
  during.advanceTo(0);
  assert.equal(during.pending.size, 0);
});

test("runFramesは指定がなければブラウザのrequestAnimationFrameを使う", (t) => {
  const frames = manualFrames();
  window.requestAnimationFrame = frames.clock.request;
  window.cancelAnimationFrame = frames.clock.cancel;
  t.after(() => {
    delete window.requestAnimationFrame;
    delete window.cancelAnimationFrame;
  });
  const cancel = runFrames(() => "continue");
  assert.equal(frames.pending.size, 1);
  cancel();
  assert.equal(frames.pending.size, 0);
});

function withBrowserNetwork(t, onLine) {
  const target = new EventTarget();
  const originalWindow = globalThis.window;
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  globalThis.window = target;
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { onLine } });
  t.after(() => {
    globalThis.window = originalWindow;
    if (original) Object.defineProperty(globalThis, "navigator", original);
    else delete globalThis.navigator;
  });
  return target;
}

test("browserConnectivityは navigator.onLine が false のときだけオフラインとみなす", (t) => {
  withBrowserNetwork(t, false);
  assert.equal(browserConnectivity.isOffline(), true);
  globalThis.navigator.onLine = true;
  assert.equal(browserConnectivity.isOffline(), false);
  delete globalThis.navigator.onLine;
  assert.equal(browserConnectivity.isOffline(), false);
});

test("waitForRetryは時間経過・online・中断のうち最初の合図で1度だけ終わり、listenerとタイマーを残さない", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const target = withBrowserNetwork(t, false);
  const listenerSignals = [];
  const addEventListener = target.addEventListener.bind(target);
  target.addEventListener = (type, listener, options) => {
    listenerSignals.push(options.signal);
    addEventListener(type, listener, options);
  };
  const track = (promise) => {
    const tracked = { settled: false };
    void promise.then(() => { tracked.settled = true; });
    return tracked;
  };
  const flush = () => new Promise((resolve) => { setImmediate(resolve); });

  const controller = new AbortController();
  const triggers = {
    online: () => target.dispatchEvent(new Event("online")),
    delay: () => t.mock.timers.tick(1),
    abort: () => controller.abort(),
  };
  for (const [name, trigger] of Object.entries(triggers)) {
    const waiting = track(browserConnectivity.waitForRetry(2000, controller.signal));
    t.mock.timers.tick(1999);
    await flush();
    assert.equal(waiting.settled, false, name);
    trigger();
    await flush();
    assert.equal(waiting.settled, true, name);
    assert.equal(listenerSignals.at(-1).aborted, true, name);
  }
  assert.equal(listenerSignals.length, 3);

  await browserConnectivity.waitForRetry(2000, AbortSignal.abort());
  assert.equal(listenerSignals.length, 3);
});

test("useLatestはcommit後のコールバックから最新値を読む", async () => {
  const seen = [];
  let ref = null;
  const view = mount(({ value }) => {
    ref = useLatest(value);
    return null;
  });
  await view.update({ value: "a" });
  seen.push(ref.current);
  await view.update({ value: "b" });
  seen.push(ref.current);
  await view.unmount();
  assert.deepEqual(seen, ["a", "b"]);
});

test("useHandlerStateはsetの直後からhandlerへ新しい値を見せ、描画中の調整はcommit後に見せる", async () => {
  let state = null;
  const rendered = [];
  const view = mount(({ limit }) => {
    state = useHandlerState(0);
    if (state.value > limit) state.adjustDuringRender(limit);
    rendered.push(state.value);
    return null;
  });
  await view.update({ limit: 10 });
  let seenInHandler = null;
  await act(async () => {
    state.set(5);
    seenInHandler = state.latest.current;
  });
  assert.equal(seenInHandler, 5);
  assert.equal(state.value, 5);
  await act(async () => { state.set(20); });
  assert.equal(state.value, 10);
  assert.equal(state.latest.current, 10);
  assert.equal(rendered.at(-1), 10);
  await view.unmount();
});

test("useBeforeUnloadPromptは有効な間だけ離脱確認を登録する", async () => {
  const listeners = recordWindowListeners();
  const view = mount(({ active }) => {
    useBeforeUnloadPrompt(active);
    return null;
  });
  await view.update({ active: false });
  assert.equal((listeners.get("beforeunload") ?? []).length, 0);
  await view.update({ active: true });
  const [listener] = listeners.get("beforeunload");
  const event = { defaultPrevented: false, returnValue: undefined, preventDefault() { this.defaultPrevented = true; } };
  listener(event);
  assert.equal(event.defaultPrevented, true);
  assert.equal(event.returnValue, "");
  await view.update({ active: false });
  assert.equal(listeners.get("beforeunload").length, 0);
  await view.update({ active: true });
  await view.unmount();
  assert.equal(listeners.get("beforeunload").length, 0);
});

test("useModalDialogは開いた時に初期focusへ移し、閉じた時にdialogを閉じて元のfocusへ戻す", async () => {
  const events = [];
  const Element = globalThis.HTMLElement;
  Element.prototype.showModal = function showModal() { this.open = true; events.push(`show:${this.tagName}`); };
  Element.prototype.close = function close() { this.open = false; events.push(`close:${this.tagName}`); };
  Element.prototype.focus = function focus(options) {
    document.activeElement = this;
    events.push(`focus:${this.tagName}:${options?.preventScroll === true}`);
  };
  Object.defineProperty(Element.prototype, "isConnected", {
    configurable: true,
    get() {
      let node = this;
      while (node.parentNode) node = node.parentNode;
      return node === document;
    },
  });
  try {
    const trigger = document.createElement("a");
    document.body.appendChild(trigger);
    document.activeElement = trigger;
    const view = mount(() => {
      const { dialogRef, initialFocusRef } = useModalDialog();
      return createElement("dialog", { ref: dialogRef }, createElement("button", { ref: initialFocusRef }));
    });
    await view.update({});
    assert.deepEqual(events, ["show:DIALOG", "focus:BUTTON:false"]);
    await view.unmount();
    assert.deepEqual(events, ["show:DIALOG", "focus:BUTTON:false", "close:DIALOG", "focus:A:true"]);
    trigger.remove();
  } finally {
    delete Element.prototype.showModal;
    delete Element.prototype.close;
    Element.prototype.focus = function focus() {};
    delete Element.prototype.isConnected;
  }
});

test("createAbortScopeはrenewで前の処理を中断し、abortで現在の処理を中断する", () => {
  const scope = createAbortScope();
  assert.equal(scope.current(), null);
  const first = scope.renew();
  const second = scope.renew();
  assert.equal(first.signal.aborted, true);
  assert.equal(second.signal.aborted, false);
  assert.equal(scope.current(), second);
  scope.abort();
  assert.equal(second.signal.aborted, true);
  assert.equal(scope.current(), null);
  const third = scope.renew();
  scope.release(first);
  assert.equal(scope.current(), third);
  scope.release(third);
  assert.equal(scope.current(), null);
  assert.equal(third.signal.aborted, false);
});

test("useAbortScopeは再描画で同じscopeを返し、unmountで実行中の処理を中断する", async () => {
  const scopes = [];
  const view = mount(() => {
    scopes.push(useAbortScope());
    return null;
  });
  await view.update({});
  await view.update({});
  const controller = scopes[0].renew();
  await view.unmount();
  assert.equal(scopes[0], scopes.at(-1));
  assert.equal(controller.signal.aborted, true);
});

for (const [name, hook] of [["useKeyedSubscription", useKeyedSubscription], ["useKeyedLayoutSubscription", useKeyedLayoutSubscription]]) {
  test(`${name}はkeyが変わった時だけ開始し、前の購読を中断して最新の関数を使う`, async () => {
    const started = [];
    const view = mount(({ subscriptionKey, label }) => {
      hook(subscriptionKey, (signal) => started.push({ label, signal }));
      return null;
    });
    await view.update({ subscriptionKey: "a", label: "a1" });
    await view.update({ subscriptionKey: "a", label: "a2" });
    assert.deepEqual(started.map((item) => item.label), ["a1"]);
    await view.update({ subscriptionKey: "b", label: "b1" });
    assert.deepEqual(started.map((item) => item.label), ["a1", "b1"]);
    assert.equal(started[0].signal.aborted, true);
    assert.equal(started[1].signal.aborted, false);
    await view.unmount();
    assert.equal(started[1].signal.aborted, true);
  });
}

test("useFocusOnChangeはkeyが変わった時に解決した要素へfocusする", async () => {
  const focused = [];
  const targets = { a: { focus: () => focused.push("a") }, b: { focus: () => focused.push("b") } };
  const view = mount(({ target }) => {
    useFocusOnChange(target, () => targets[target] ?? null);
    return null;
  });
  await view.update({ target: "a" });
  await view.update({ target: "a" });
  await view.update({ target: "b" });
  await view.update({ target: "none" });
  await view.unmount();
  assert.deepEqual(focused, ["a", "b"]);
});

test("useFocusOnChangeは頼まれたときだけ、画面を動かさずにfocusする", async () => {
  const options = [];
  const target = { focus: (asked) => options.push(asked) };
  const view = mount(({ step, preventScroll }) => {
    useFocusOnChange(step, () => target, { preventScroll });
    return null;
  });
  await view.update({ step: "a" });
  await view.update({ step: "b", preventScroll: true });
  await view.unmount();
  assert.deepEqual(options, [{ preventScroll: false }, { preventScroll: true }]);
});

test("useFocusOnChangeはrevealを渡すと、focusした後に渡された要素を順に見えるところまで動かす", async () => {
  const calls = [];
  const target = { focus: () => calls.push("focus") };
  const part = (name) => ({ scrollIntoView: (options) => calls.push([name, options]) });
  const view = mount(({ step, revealed }) => {
    useFocusOnChange(step, () => target, { reveal: (focused) => (focused === target ? revealed : []) });
    return null;
  });
  await view.update({ step: "a", revealed: [part("frame"), part("message")] });
  await view.update({ step: "a", revealed: [part("frame"), part("message")] });
  await view.update({ step: "b", revealed: [] });
  await view.unmount();
  assert.deepEqual(calls, ["focus", ["frame", { block: "nearest" }], ["message", { block: "nearest" }], "focus"]);
});

test("useRevealOnMountは出したときに頼まれていれば一度だけ見えるところまで動かし、あとから頼んでも動かさない", async () => {
  const view = mount(({ line, reveal }) => line === undefined ? null : createElement(Line, { key: line, id: line, reveal }));
  function Line({ id, reveal }) {
    return createElement("p", { id, ref: useRevealOnMount(reveal) });
  }
  const revealed = () => (document.scrolledIntoView ?? []).map(({ element, options }) => [element.getAttribute("id"), options]);
  document.scrolledIntoView = [];
  await view.update({ line: "asked", reveal: true });
  await view.update({ line: "asked", reveal: false });
  await view.update({ line: "asked", reveal: true });
  assert.deepEqual(revealed(), [["asked", { block: "nearest" }]]);
  await view.update({ line: "unasked", reveal: false });
  await view.update({ line: "unasked", reveal: true });
  await view.unmount();
  assert.deepEqual(revealed(), [["asked", { block: "nearest" }]]);
});

test("useScheduledTaskはtriggerが同じ間は一度だけ実行し、変更・nullで予約を取り消す", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const ran = [];
  const view = mount(({ trigger, label }) => {
    useScheduledTask(trigger, 500, () => ran.push(label));
    return null;
  });
  await view.update({ trigger: "a", label: "a1" });
  t.mock.timers.tick(300);
  await view.update({ trigger: "a", label: "a2" });
  t.mock.timers.tick(200);
  assert.deepEqual(ran, ["a2"]);
  await view.update({ trigger: "b", label: "b" });
  t.mock.timers.tick(300);
  await view.update({ trigger: "c", label: "c" });
  t.mock.timers.tick(300);
  assert.deepEqual(ran, ["a2"]);
  t.mock.timers.tick(200);
  assert.deepEqual(ran, ["a2", "c"]);
  await view.update({ trigger: "d", label: "d" });
  await view.update({ trigger: null, label: "none" });
  t.mock.timers.tick(1000);
  await view.update({ trigger: "e", label: "e" });
  await view.unmount();
  t.mock.timers.tick(1000);
  assert.deepEqual(ran, ["a2", "c"]);
});

test("object URLは次のURL作成とunmountで解放する", async () => {
  const created = [];
  const revoked = [];
  const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
  URL.createObjectURL = () => { const url = `blob:${created.length}`; created.push(url); return url; };
  URL.revokeObjectURL = (url) => { revoked.push(url); };
  try {
    const registry = createObjectUrlRegistry();
    assert.equal(registry.replace(new Blob(["a"])), "blob:0");
    assert.deepEqual(revoked, []);
    assert.equal(registry.replace(new Blob(["b"])), "blob:1");
    assert.deepEqual(revoked, ["blob:0"]);
    registry.revokeAll();
    assert.deepEqual(revoked, ["blob:0", "blob:1"]);

    let urls = null;
    const view = mount(() => {
      urls = useObjectUrls();
      return null;
    });
    await view.update({});
    urls.replace(new Blob(["c"]));
    await view.unmount();
    assert.deepEqual(revoked, ["blob:0", "blob:1", "blob:2"]);
  } finally {
    URL.createObjectURL = original.create;
    URL.revokeObjectURL = original.revoke;
  }
});

test("useIsMountedはcommit後にtrue、unmount後にfalseを返し、同じ関数を返す", async () => {
  const seen = [];
  const view = mount(() => {
    const isMounted = useIsMounted();
    seen.push({ isMounted, during: isMounted() });
    return null;
  });
  await view.update({});
  await view.update({});
  const isMounted = seen[0].isMounted;
  assert.equal(seen[0].during, false);
  assert.equal(isMounted(), true);
  assert.equal(seen[1].isMounted, isMounted);
  await view.unmount();
  assert.equal(isMounted(), false);
});

test("useCommittedValueはcommitされた値だけを示し、unmountでnullにする", async () => {
  let committed = null;
  const view = mount(({ value }) => {
    committed = useCommittedValue(value);
    return null;
  });
  await view.update({ value: "a" });
  assert.equal(committed.current, "a");
  await view.update({ value: "b" });
  assert.equal(committed.current, "b");
  await view.unmount();
  assert.equal(committed.current, null);
});

test("useUnmountは再描画では呼ばず、unmountで最新の後片付けを一度だけ呼ぶ", async () => {
  const calls = [];
  function Probe({ label }) {
    useUnmount(() => calls.push(label));
    return null;
  }
  const view = mount(Probe);
  await view.update({ label: "first" });
  await view.update({ label: "second" });
  assert.deepEqual(calls, []);
  await view.unmount();
  assert.deepEqual(calls, ["second"]);
});

test("webStorageは指定した種類の保存先をそのまま返し、使えない端末では呼び出し側へthrowする", () => {
  const local = { getItem: () => "local" };
  const session = { getItem: () => "session" };
  const original = { local: Object.getOwnPropertyDescriptor(window, "localStorage"), session: Object.getOwnPropertyDescriptor(window, "sessionStorage") };
  try {
    Object.defineProperty(window, "localStorage", { configurable: true, get: () => local });
    Object.defineProperty(window, "sessionStorage", { configurable: true, get: () => session });
    assert.equal(webStorage("local"), local);
    assert.equal(webStorage("session"), session);
    Object.defineProperty(window, "sessionStorage", { configurable: true, get: () => { throw new DOMException("blocked", "SecurityError"); } });
    assert.throws(() => webStorage("session"), { name: "SecurityError" });
    assert.equal(webStorage("local"), local);
  } finally {
    for (const [kind, descriptor] of Object.entries(original)) {
      if (descriptor) Object.defineProperty(window, `${kind}Storage`, descriptor);
      else delete window[`${kind}Storage`];
    }
  }
});

const datasetScript = { storageKey: "minori:theme", datasetKey: "theme", allowed: ["light", "dark", "system"], fallback: "system" };

function runDatasetScript(options, getItem) {
  const documentElement = { dataset: {} };
  new Function("window", "document", storedDatasetScriptSource(options))({ localStorage: { getItem } }, { documentElement });
  return documentElement.dataset;
}

test("StoredDatasetScriptは保存値が許可された値のときだけdatasetへ写し、ほかはfallbackにする", () => {
  assert.deepEqual(runDatasetScript(datasetScript, (key) => (key === "minori:theme" ? "dark" : null)), { theme: "dark" });
  assert.deepEqual(runDatasetScript(datasetScript, () => null), { theme: "system" });
  assert.deepEqual(runDatasetScript(datasetScript, () => "constructor"), { theme: "system" });
  assert.deepEqual(runDatasetScript(datasetScript, () => { throw new DOMException("blocked", "SecurityError"); }), { theme: "system" });
  assert.deepEqual(runDatasetScript({ ...datasetScript, datasetKey: "motion", fallback: "full" }, () => "light"), { motion: "light" });
});

test("StoredDatasetScriptは設定の文字列でscript要素を閉じられず、描画結果は同じ中身のscript要素1つ", () => {
  const hostile = { storageKey: "</script><script>alert(1)</script>", datasetKey: "theme", allowed: ["</script>"], fallback: "<!--" };
  const source = storedDatasetScriptSource(hostile);
  assert.doesNotMatch(source, /<\/|<!--|<script/iu);
  assert.deepEqual(runDatasetScript(hostile, (key) => (key === hostile.storageKey ? "</script>" : null)), { theme: "</script>" });
  assert.deepEqual(runDatasetScript(hostile, () => "x"), { theme: "<!--" });
  const markup = renderToStaticMarkup(createElement(StoredDatasetScript, datasetScript));
  assert.equal(markup, `<script>${storedDatasetScriptSource(datasetScript)}</script>`);
});

test("postAuthは認証APIへ同一オリジンのJSONをPOSTし、sign-outは従来どおり{}を送り、応答と通信失敗をそのまま呼び出し側へ返す", async () => {
  const calls = [];
  const response = new Response("{}", { status: 401 });
  const result = await postAuth("sign-in/email", { email: "a@example.com", password: "p" }, async (input, init) => { calls.push({ input, init }); return response; });
  assert.equal(result, response);
  assert.deepEqual(calls, [{
    input: "/api/auth/sign-in/email",
    init: { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: "{\"email\":\"a@example.com\",\"password\":\"p\"}" },
  }]);
  await postAuth("sign-out", {}, async (input, init) => { calls.push({ input, body: init.body }); return response; });
  assert.deepEqual(calls.at(-1), { input: "/api/auth/sign-out", body: "{}" });
  const offline = new TypeError("Failed to fetch");
  await assert.rejects(postAuth("revoke-all", { password: "p" }, async () => { throw offline; }), (reason) => reason === offline);
});

test("postAuthは注入がなければ呼び出した時点のfetchを使う", async (t) => {
  const response = new Response("{}");
  const seen = [];
  t.mock.method(globalThis, "fetch", async (input) => { seen.push(input); return response; });
  assert.equal(await postAuth("verify-email", { token: "t" }), response);
  assert.deepEqual(seen, ["/api/auth/verify-email"]);
});

test("getSameOriginFileは同一オリジンのパスへ資格情報と中断の合図を付けてGETする", async () => {
  const controller = new AbortController();
  const response = new Response("png");
  const calls = [];
  const result = await getSameOriginFile("/api/v1/files/f1?download=1", controller.signal, async (input, init) => { calls.push({ input, init }); return response; });
  assert.equal(result, response);
  assert.deepEqual(calls, [{ input: "/api/v1/files/f1?download=1", init: { credentials: "same-origin", signal: controller.signal } }]);
});

test("iOSアプリが差し込むCapacitorの橋があるときだけ、アプリの中だと判定する", () => {
  const webView = createContext({ Document: class Document {}, HTMLDocument: class HTMLDocument {}, XMLHttpRequest: class XMLHttpRequest {}, document: { addEventListener() {} } });
  webView.window = webView;
  runInContext(IOS_WEBVIEW_BRIDGE_SOURCE, webView);
  assert.equal(typeof webView.Capacitor, "object");
  assert.equal(isInsideNativeApp(webView), true);
  for (const Capacitor of [undefined, null, true, "ios", [], {}, { isNativePlatform: true }, { isNativePlatform: () => false }, { isNativePlatform: () => "ios" }]) {
    assert.equal(isInsideNativeApp({ Capacitor }), false);
  }
  assert.equal(isInsideNativeApp(), false);
});
