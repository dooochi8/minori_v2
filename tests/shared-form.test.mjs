import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const model = await import("../apps/client/dist/types/app/shared-form/model.js");
const [route, components, panel, sampleRun, routes] = await Promise.all([
  readFile(new URL("../apps/client/app/routes/shared-form.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/shared-form/components.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/shared-form/version-panel.tsx", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/shared-form/sample-run.ts", import.meta.url), "utf8"),
  readFile(new URL("../apps/client/app/routes.ts", import.meta.url), "utf8"),
]);

test("確認が必要な入力は実行中の前に止まり、空入力では進まない", () => {
  let state = model.createSharedFormState();
  state = model.reduceSharedForm(state, { type: "continue" }, true);
  assert.equal(state.phase, "input");
  assert.match(state.error, /入力/);
  state = model.reduceSharedForm(state, { type: "edit", value: "園だよりの下書き" }, true);
  state = model.reduceSharedForm(state, { type: "continue" }, true);
  assert.equal(state.phase, "privacy");
  state = model.reduceSharedForm(state, { type: "confirm" }, true);
  assert.equal(state.phase, "running");
  state = model.reduceSharedForm(state, { type: "finish", outcome: { kind: "completed", draft: "合成の下書き" } }, true);
  assert.equal(state.phase, "result");
  assert.equal(model.presentSharedForm(state.outcome).tone, "draft");
});

test("empty refused failed は完成下書きと区別し、partialの本文は持たない", () => {
  const empty = model.presentSharedForm({ kind: "empty" });
  const refused = model.presentSharedForm({ kind: "refused", code: "policy_refusal" });
  const failed = model.presentSharedForm({ kind: "failed" });
  const withheld = model.presentWithheldPartial();
  assert.equal(empty.tone, "empty");
  assert.equal(refused.tone, "refused");
  assert.equal(failed.tone, "failed");
  assert.equal(withheld.tone, "withheld");
  for (const view of [empty, refused, failed, withheld]) {
    assert.equal("draft" in view, false);
    assert.notEqual(view.title, "下書き");
  }
  assert.doesNotMatch(JSON.stringify(withheld), /途中文|partial/u);
});

test("結果からの再生成は実行中へ戻り、実行中の再生成は無視する", () => {
  let state = model.createSharedFormState();
  state = model.reduceSharedForm(state, { type: "edit", value: "本文" }, false);
  state = model.reduceSharedForm(state, { type: "continue" }, false);
  state = model.reduceSharedForm(state, { type: "finish", outcome: { kind: "completed", draft: "原文" } }, false);
  state = model.reduceSharedForm(state, { type: "rerun" }, false);
  assert.equal(state.phase, "running");
  assert.equal(state.outcome, null);
  assert.equal(model.reduceSharedForm(state, { type: "rerun" }, false).phase, "running");
});

test("共通画面は合成結果だけを示し、通信とホームカタログを足さない", () => {
  assert.match(routes, /\.\.\.\(import\.meta\.env\.DEV \? \[route\("ai\/shared-form", "routes\/shared-form\.tsx"\)\] : \[\]\)/u);
  assert.match(route, /privacyNoticeRequired/u);
  assert.match(route, /途中結果は表示しない/u);
  assert.match(sampleRun, /mode === "initial"/u);
  assert.match(sampleRun, /再生成の原文です/u);
  assert.match(components, /formDocument === null \? "initial" : "regenerate"/u);
  assert.match(components, /確認して続ける/u);
  assert.match(components, /実行中です/u);
  assert.match(components, /regenerateFormDocument/u);
  assert.match(panel, /版として保存/u);
  assert.match(panel, /自動保存は版を作りません/u);
  assert.match(panel, /再生成/u);
  assert.match(panel, /共有する/u);
  assert.match(panel, /textToCopy/u);
  assert.doesNotMatch(`${route}\n${components}\n${panel}`, /fetch\(|localStorage|indexedDB|ダウンロード/u);
  assert.match(components, /sharedFormRunStarts\(state, next, runs\.current\(\) !== null\)/u);
  assert.doesNotMatch(components, /useEffect|\[onRun,/u);
  assert.doesNotMatch(route, /AI_APPS/u);
});

test("実行はrunningへ入った遷移で一度だけ始まり、実行中の再送信やonRunの差し替えでは始まらない", () => {
  let state = model.createSharedFormState();
  state = model.reduceSharedForm(state, { type: "edit", value: "園だより" }, false);
  const running = model.reduceSharedForm(state, { type: "continue" }, false);
  assert.equal(model.sharedFormRunStarts(state, running, false), true);
  assert.equal(model.sharedFormRunStarts(state, running, true), false);
  const resubmitted = model.reduceSharedForm(running, { type: "continue" }, false);
  assert.equal(model.sharedFormRunStarts(running, resubmitted, false), false);
  assert.equal(model.sharedFormRunStarts(running, running, false), false);
  const privacy = model.reduceSharedForm(state, { type: "continue" }, true);
  assert.equal(model.sharedFormRunStarts(state, privacy, false), false);
  const confirmed = model.reduceSharedForm(privacy, { type: "confirm" }, true);
  assert.equal(model.sharedFormRunStarts(privacy, confirmed, false), true);
  const result = model.reduceSharedForm(running, { type: "finish", outcome: { kind: "failed" } }, false);
  const rerun = model.reduceSharedForm(result, { type: "rerun" }, false);
  assert.equal(model.sharedFormRunStarts(result, rerun, false), true);
});
