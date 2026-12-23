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

function Heading({ signal, accepted }) {
  const shown = useGenerationDone(signal, accepted);
  return createElement("h2", { id: "result-title" }, "生成結果", createElement(GenerationDoneMark, { shown }));
}

function mountHeading() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const mark = () => findAll(container, (node) => (node.getAttribute("class") ?? "").split(" ").includes("generation-done-mark"))[0] ?? null;
  const show = async (signal, accepted) => { await act(async () => { root.render(createElement(Heading, { signal, accepted })); }); };
  const view = {
    checked: () => mark() !== null,
    mark,
    headingText: () => findAll(container, (node) => node.tagName === "H2")[0].textContent,
    async submit() { await show("generating", null); },
    async accepted(runId) { await show("waiting", runId); await show("generating", runId); },
    async finishes(runId, signal = "succeeded") { await show(signal, runId); },
    async generateHere(runId) { await view.submit(); await view.accepted(runId); await view.finishes(runId); },
    async startRegenerate(fromRunId) { await show("generating", fromRunId); },
    async acceptanceUnknown(fromRunId) { await show("waiting", fromRunId); },
    async rechecks(runId) { await show("waiting", runId); },
    async opens() { await show("waiting", null); await show("succeeded", null); },
    async returnsToAccepted(runId) { await show("waiting", runId); await show("succeeded", runId); },
    async remount() { await act(async () => { root.unmount(); }); container.remove(); return mountHeading(); },
    async unmount() { await act(async () => { root.unmount(); }); container.remove(); },
  };
  return view;
}

test("この画面で受け付けた実行が成功したときだけ、見出しの横に読み上げないチェックを描いて出す", async () => {
  const view = mountHeading();
  await view.submit();
  await view.accepted("run-a");
  assert.equal(view.checked(), false, "生成中は出さない");
  await view.finishes("run-a");
  assert.equal(view.checked(), true);
  assert.equal(view.mark().getAttribute("aria-hidden"), "true");
  assert.equal(view.mark().getAttribute("data-drawn"), "true", "出るときに線を描く印を付ける");
  assert.match(view.mark().getAttribute("class"), /\bcheck-mark--still-when-reduced\b/u, "視差効果を減らす設定では線を動かさない印を付ける");
  assert.equal(view.headingText(), "生成結果", "見出しの文字（読み上げの名前）は変えない");
  await view.rechecks("run-a");
  assert.equal(view.checked(), false, "結果を確かめ直している間は出さない");
  await view.finishes("run-a");
  assert.equal(view.checked(), true, "同じ結果の状態を再確認し終えたら、また出す");
  await view.unmount();
});

test("保存済みの成功した結果を開いただけ、または再読み込みした後では出さない", async () => {
  const view = mountHeading();
  await view.opens();
  assert.equal(view.checked(), false);
  await view.generateHere("run-b");
  assert.equal(view.checked(), true);
  const reloaded = await view.remount();
  await reloaded.opens();
  assert.equal(reloaded.checked(), false, "ページを開き直したら、終わった瞬間ではないので出さない");
  await reloaded.unmount();
});

test("終わり方が成功でなければ出さず、同じ実行や前の結果が後から成功に見えても出さない", async () => {
  const view = mountHeading();
  await view.submit();
  await view.accepted("run-x");
  await view.finishes("run-x", "ended");
  assert.equal(view.checked(), false);
  await view.returnsToAccepted("run-x");
  assert.equal(view.checked(), false, "終わった実行には出し直さない");
  await view.opens();
  assert.equal(view.checked(), false, "終わった後に開いた成功結果には出さない");
  await view.unmount();
});

test("再生成では前のチェックを消し、新しく受け付けた結果が成功したら出し直す", async () => {
  const view = mountHeading();
  await view.generateHere("run-a");
  await view.startRegenerate("run-a");
  assert.equal(view.checked(), false, "再生成中は前の結果のチェックを残さない");
  await view.accepted("run-b");
  await view.finishes("run-b");
  assert.equal(view.checked(), true);
  await view.unmount();
});

test("再生成の受付が分からないまま解除して元の結果を読み直しても出さない", async () => {
  const generated = mountHeading();
  await generated.generateHere("run-a");
  await generated.startRegenerate("run-a");
  await generated.acceptanceUnknown("run-a");
  await generated.returnsToAccepted("run-a");
  assert.equal(generated.checked(), false, "この画面で作った結果でも、再生成を始めた後は出し直さない");
  await generated.unmount();

  const opened = mountHeading();
  await opened.opens();
  await opened.startRegenerate(null);
  await opened.acceptanceUnknown(null);
  await opened.opens();
  assert.equal(opened.checked(), false, "開いた結果から再生成し、解除して元の結果に戻っても出さない");
  await opened.unmount();
});

test("生成中や成功の後に別の結果へ移ったら出さず、戻っても出さない", async () => {
  const moved = mountHeading();
  await moved.submit();
  await moved.accepted("run-b");
  await moved.rechecks("run-b");
  await moved.opens();
  assert.equal(moved.checked(), false, "取得が失敗している間に前の結果へ移っても出さない");
  await moved.returnsToAccepted("run-b");
  assert.equal(moved.checked(), false, "一度離れた結果に戻っても出さない");
  await moved.unmount();

  const view = mountHeading();
  await view.generateHere("run-a");
  await view.opens();
  assert.equal(view.checked(), false);
  await view.returnsToAccepted("run-a");
  assert.equal(view.checked(), false);
  await view.unmount();
});

test("実行の記録は、確定した結果があるときだけ成功、精算前で本文がないときは待ち、途中は生成中として読む", () => {
  assert.equal(runGenerationSignal(run("run-a", "succeeded")), "succeeded");
  assert.equal(runGenerationSignal(run("run-a", "succeeded", { settlementStatus: "reconciliation_pending" })), "succeeded");
  assert.equal(runGenerationSignal(run("run-a", "succeeded", { result: null, settlementStatus: "not_started" })), "waiting");
  assert.equal(runGenerationSignal(run("run-a", "succeeded", { result: null, settlementStatus: "settled" })), "ended", "保持期限切れで本文がない成功は終わり");
  assert.equal(runGenerationSignal(run("run-a", "succeeded", { result: null, outcome: { kind: "refused", code: null } })), "ended", "安全上の見送りは成功として扱わない");
  assert.equal(runGenerationSignal(run("run-a", "succeeded", { result: null, outcome: { kind: "empty", code: null } })), "ended");
  assert.equal(runGenerationSignal(run("run-a", "failed")), "ended");
  assert.equal(runGenerationSignal(run("run-a", "cancelled")), "ended");
  assert.equal(runGenerationSignal(run("run-a", "queued")), "generating");
  assert.equal(runGenerationSignal(run("run-a", "running")), "generating");
});

test("文章の作成画面の状態を合図に読み替える。再生成を断られたら前の成功は成功として扱わない", () => {
  const target = { runId: "run-a" };
  assert.equal(textGenerationSignal({ kind: "submitting" }), "generating");
  assert.equal(textGenerationSignal({ kind: "ready", target, run: run("run-a", "succeeded"), submission: { kind: "submitting" } }), "generating");
  assert.equal(textGenerationSignal({ kind: "ready", target, run: run("run-a", "running") }), "generating");
  assert.equal(textGenerationSignal({ kind: "ready", target, run: run("run-a", "succeeded") }), "succeeded");
  assert.equal(textGenerationSignal({ kind: "ready", target, run: run("run-a", "succeeded"), submission: { kind: "quota_rejected", reason: "quota_exceeded", retry: "explicit" } }), "ended");
  assert.equal(textGenerationSignal({ kind: "ready", target, run: run("run-a", "failed") }), "ended");
  for (const kind of ["loading", "observation_failed", "acceptance_unknown"]) assert.equal(textGenerationSignal({ kind, target }), "waiting", kind);
  assert.equal(textGenerationSignal({ kind: "idle" }), "ended");
  assert.equal(textGenerationSignal({ kind: "idle", submission: { kind: "request_rejected", reason: "invalid", retry: "explicit" } }), "ended");
  assert.equal(textGenerationSignal({ kind: "error", reason: "unavailable" }), "ended");
});

test("画像の作成画面の状態を合図に読み替える", () => {
  assert.equal(imageGenerationSignal({ kind: "submitting" }), "generating");
  assert.equal(imageGenerationSignal({ kind: "ready", run: run("run-a", "running", { featureId: "nurie" }), observing: true }), "generating");
  assert.equal(imageGenerationSignal({ kind: "ready", run: run("run-a", "succeeded", { featureId: "nurie" }), observing: false }), "succeeded");
  assert.equal(imageGenerationSignal({ kind: "ready", run: run("run-a", "cancelled", { featureId: "nurie" }), observing: false }), "ended");
  assert.equal(imageGenerationSignal({ kind: "loading", runId: "run-a" }), "waiting");
  assert.equal(imageGenerationSignal({ kind: "unknown", runId: null }), "waiting");
  assert.equal(imageGenerationSignal({ kind: "failed", message: "x" }), "ended");
  assert.equal(imageGenerationSignal({ kind: "idle" }), "ended");
});
