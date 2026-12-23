import assert from "node:assert/strict";
import { register } from "node:module";
import test from "node:test";

import { findAll, installMinDom } from "./helpers/min-dom.mjs";

register(new URL("./helpers/ignore-css.mjs", import.meta.url));
register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
installMinDom();
const { act, createElement } = await import("../apps/client/node_modules/react/index.js");
const { createRoot } = await import("../apps/client/node_modules/react-dom/client.js");
const { runGenerationSignal } = await import("../apps/client/dist/types/app/generation-done.js");
const { useGenerationDone } = await import("../apps/client/dist/types/app/generation-done-hooks.js");
const { GenerationDoneMark } = await import("../apps/client/dist/types/app/generation-done-mark.js");
const { textGenerationSignal } = await import("../apps/client/dist/types/app/text-generation/submission.js");
const { imageGenerationSignal } = await import("../apps/client/dist/types/app/image-generation/model.js");

function run(runId, status, overrides = {}) {
  const succeeded = status === "succeeded";
  return {
    runId, organizationId: "org-1", userId: "user-1", featureId: "geki", status,
    settlementStatus: succeeded ? "settled" : "not_started",
    result: succeeded ? { kind: "text", reference: `artifact-${runId}`, content: "{}" } : null,
    outcome: succeeded ? { kind: "completed", code: null } : status === "failed" ? { kind: "failed", code: "provider_error" } : status === "cancelled" ? { kind: "cancelled", code: null } : null,
    artifactIds: [],
    ...overrides,
  };
}

const generating = { kind: "generating" };
const waiting = { kind: "waiting" };
const ended = { kind: "ended" };
const succeeded = (runId) => ({ kind: "succeeded", runId });

function Heading({ signal }) {
  const shown = useGenerationDone(signal);
  return createElement("h2", { id: "result-title" }, "生成結果", createElement(GenerationDoneMark, { shown }));
}

function mountHeading() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const mark = () => findAll(container, (node) => (node.getAttribute("class") ?? "").split(" ").includes("generation-done-mark"))[0] ?? null;
  return {
    async show(signal) { await act(async () => { root.render(createElement(Heading, { signal })); }); },
    async walk(...signals) { for (const signal of signals) await this.show(signal); },
    checked: () => mark() !== null,
    mark,
    headingText: () => findAll(container, (node) => node.tagName === "H2")[0].textContent,
    async remount() { await act(async () => { root.unmount(); }); container.remove(); return mountHeading(); },
    async unmount() { await act(async () => { root.unmount(); }); container.remove(); },
  };
}

test("この画面で生成を見届けて成功したときだけ、見出しの横に読み上げないチェックを描いて出す", async () => {
  const view = mountHeading();
  await view.walk(ended, generating);
  assert.equal(view.checked(), false, "生成中は出さない");
  await view.walk(waiting, generating, succeeded("run-a"));
  assert.equal(view.checked(), true);
  assert.equal(view.mark().getAttribute("aria-hidden"), "true");
  assert.equal(view.mark().getAttribute("data-drawn"), "true", "出るときに線を描く印を付ける");
  assert.equal(view.headingText(), "生成結果", "見出しの文字（読み上げの名前）は変えない");
  await view.walk(waiting, succeeded("run-a"));
  assert.equal(view.checked(), true, "同じ結果の状態を再確認しても消さない");
  await view.unmount();
});

test("保存済みの成功した結果を開いただけ、または再読み込みした後では出さない", async () => {
  const view = mountHeading();
  await view.walk(ended, waiting, succeeded("run-a"));
  assert.equal(view.checked(), false);
  await view.walk(generating, succeeded("run-a"));
  assert.equal(view.checked(), true);
  const reloaded = await view.remount();
  await reloaded.walk(waiting, succeeded("run-a"));
  assert.equal(reloaded.checked(), false, "ページを開き直したら、終わった瞬間ではないので出さない");
  await reloaded.unmount();
});

test("失敗・キャンセル・受付の拒否で終わったら出さず、その後に別の成功した結果を開いても出さない", async () => {
  for (const end of [runGenerationSignal(run("run-f", "failed")), runGenerationSignal(run("run-c", "cancelled")), ended]) {
    const view = mountHeading();
    await view.walk(generating, waiting, end);
    assert.equal(view.checked(), false, JSON.stringify(end));
    await view.walk(waiting, succeeded("run-old"));
    assert.equal(view.checked(), false, `終わった後に開いた成功結果には出さない: ${JSON.stringify(end)}`);
    await view.unmount();
  }
});

test("再生成では前のチェックを消し、新しい結果が成功したら出し直す。別の結果へ移ったら消す", async () => {
  const view = mountHeading();
  await view.walk(generating, succeeded("run-a"));
  assert.equal(view.checked(), true);
  await view.show(generating);
  assert.equal(view.checked(), false, "再生成中は前の結果のチェックを残さない");
  await view.walk(waiting, succeeded("run-b"));
  assert.equal(view.checked(), true);
  await view.walk(waiting, succeeded("run-a"));
  assert.equal(view.checked(), false, "生成していない別の結果へ移ったら出さない");
  await view.show(succeeded("run-b"));
  assert.equal(view.checked(), false, "一度消えたら、戻っても出さない");
  await view.unmount();
});

test("実行の記録は、確定した結果があるときだけ成功、精算前で本文がないときは待ち、途中は生成中として読む", () => {
  assert.deepEqual(runGenerationSignal(run("run-a", "succeeded")), succeeded("run-a"));
  assert.deepEqual(runGenerationSignal(run("run-a", "succeeded", { settlementStatus: "reconciliation_pending" })), succeeded("run-a"));
  assert.deepEqual(runGenerationSignal(run("run-a", "succeeded", { result: null, settlementStatus: "not_started" })), waiting);
  assert.deepEqual(runGenerationSignal(run("run-a", "succeeded", { result: null, settlementStatus: "settled" })), ended, "保持期限切れで本文がない成功は終わり");
  assert.deepEqual(runGenerationSignal(run("run-a", "succeeded", { result: null, outcome: { kind: "refused", code: null } })), ended, "安全上の見送りは成功として扱わない");
  assert.deepEqual(runGenerationSignal(run("run-a", "succeeded", { result: null, outcome: { kind: "empty", code: null } })), ended);
  assert.deepEqual(runGenerationSignal(run("run-a", "failed")), ended);
  assert.deepEqual(runGenerationSignal(run("run-a", "cancelled")), ended);
  assert.deepEqual(runGenerationSignal(run("run-a", "queued")), generating);
  assert.deepEqual(runGenerationSignal(run("run-a", "running")), generating);
});

test("文章の作成画面の状態を合図に読み替える。再生成を断られたら前の成功は成功として扱わない", () => {
  const target = { runId: "run-a" };
  assert.deepEqual(textGenerationSignal({ kind: "submitting" }), generating);
  assert.deepEqual(textGenerationSignal({ kind: "ready", target, run: run("run-a", "succeeded"), submission: { kind: "submitting" } }), generating);
  assert.deepEqual(textGenerationSignal({ kind: "ready", target, run: run("run-a", "running") }), generating);
  assert.deepEqual(textGenerationSignal({ kind: "ready", target, run: run("run-a", "succeeded") }), succeeded("run-a"));
  assert.deepEqual(textGenerationSignal({ kind: "ready", target, run: run("run-a", "succeeded"), submission: { kind: "quota_rejected", reason: "quota_exceeded", retry: "explicit" } }), ended);
  assert.deepEqual(textGenerationSignal({ kind: "ready", target, run: run("run-a", "failed") }), ended);
  for (const kind of ["loading", "observation_failed", "acceptance_unknown"]) assert.deepEqual(textGenerationSignal({ kind, target }), waiting, kind);
  assert.deepEqual(textGenerationSignal({ kind: "idle" }), ended);
  assert.deepEqual(textGenerationSignal({ kind: "idle", submission: { kind: "request_rejected", reason: "invalid", retry: "explicit" } }), ended);
  assert.deepEqual(textGenerationSignal({ kind: "error", reason: "unavailable" }), ended);
});

test("画像の作成画面の状態を合図に読み替える", () => {
  assert.deepEqual(imageGenerationSignal({ kind: "submitting" }), generating);
  assert.deepEqual(imageGenerationSignal({ kind: "ready", run: run("run-a", "running", { featureId: "nurie" }), observing: true }), generating);
  assert.deepEqual(imageGenerationSignal({ kind: "ready", run: run("run-a", "succeeded", { featureId: "nurie" }), observing: false }), succeeded("run-a"));
  assert.deepEqual(imageGenerationSignal({ kind: "ready", run: run("run-a", "cancelled", { featureId: "nurie" }), observing: false }), ended);
  assert.deepEqual(imageGenerationSignal({ kind: "loading", runId: "run-a" }), waiting);
  assert.deepEqual(imageGenerationSignal({ kind: "unknown", runId: null }), waiting);
  assert.deepEqual(imageGenerationSignal({ kind: "failed", message: "x" }), ended);
  assert.deepEqual(imageGenerationSignal({ kind: "idle" }), ended);
});
