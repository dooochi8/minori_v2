import assert from "node:assert/strict";
import test from "node:test";

import fc from "fast-check";

import { fuzzOptions } from "./helpers/fuzz-runs.mjs";
import { edgeKeys, readStateCharts } from "./helpers/state-chart.mjs";

const ai = await import("../apps/api/dist/domain/ai/index.js");
const { RUN_STATUSES, cancelRun, createRun, resolveRunReconciliation, transitionRun } = ai;

const TERMINAL = new Set(["succeeded", "failed", "cancelled"]);
const RESOLUTIONS = ["succeeded", "failed", "cancelled"];
const RECONCILABLE = RUN_STATUSES.filter((status) => status !== "queued");
const [runChart, reconciliationChart] = await readStateCharts(new URL("../docs/harness/state-charts/ai-run.md", import.meta.url));

function runIn(status, overrides = {}) {
  return { ...createRun({ id: "run-1", organizationId: "org-a", userId: "user-a", featureId: "mail" }), status, ...overrides };
}

function attempt(action) {
  try {
    return { ok: true, value: action() };
  } catch (error) {
    return { ok: false, error };
  }
}

function resolution(kind, resultReference = "result-1") {
  return kind === "succeeded" ? { status: kind, resultReference } : { status: kind };
}

function implementedTransitions() {
  const edges = [];
  for (const from of RUN_STATUSES) {
    for (const to of RUN_STATUSES) {
      if (from === to) continue;
      if (attempt(() => transitionRun(runIn(from), to)).ok) edges.push(`${from}->${to}`);
    }
  }
  return edges.sort();
}

function implementedReconciliations() {
  const edges = [];
  for (const from of RECONCILABLE) {
    for (const kind of RESOLUTIONS) {
      const committed = from === "succeeded" ? "result-1" : null;
      const result = attempt(() => resolveRunReconciliation(runIn(from, { settlementStatus: "reconciliation_pending", resultReference: committed }), resolution(kind)));
      if (result.ok) edges.push(`${from}->${result.value.status}[${kind}]`);
    }
  }
  return edges.sort();
}

test("状態遷移図の状態は RUN_STATUSES と一致し、辺は transitionRun の実装と一致する", () => {
  assert.deepEqual([...runChart.states.keys()].sort(), [...RUN_STATUSES].sort());
  assert.deepEqual(edgeKeys(runChart.edges), implementedTransitions());
  assert.deepEqual(runChart.edges.filter((edge) => edge.from === "[*]").map((edge) => edge.to), [createRun({ id: "r", organizationId: "o", userId: "u", featureId: "f" }).status]);
  assert.deepEqual(runChart.edges.filter((edge) => edge.to === "[*]").map((edge) => edge.from).sort(), [...TERMINAL].sort());
});

test("精算確認待ちの図の辺は resolveRunReconciliation の実装と一致する", () => {
  assert.deepEqual(edgeKeys(reconciliationChart.edges, { withTag: true }), implementedReconciliations());
});

const operation = fc.oneof(
  fc.record({ kind: fc.constant("transition"), to: fc.constantFrom(...RUN_STATUSES) }),
  fc.record({ kind: fc.constant("cancel") }),
);

test("どんな操作列でも状態は図の辺に沿ってしか変わらず、終端からは動かない", () => {
  const allowed = new Set(edgeKeys(runChart.edges));
  fc.assert(fc.property(fc.array(operation, { maxLength: 12 }), (operations) => {
    let run = runIn("queued");
    for (const op of operations) {
      const before = run;
      const result = attempt(() => (op.kind === "cancel" ? cancelRun(before) : transitionRun(before, op.to)));
      if (!result.ok) {
        assert.match(result.error.message, /invalid AI run transition/u);
        continue;
      }
      run = result.value;
      if (run.status !== before.status) {
        assert.ok(allowed.has(`${before.status}->${run.status}`), `${before.status}->${run.status}`);
        assert.equal(TERMINAL.has(before.status), false, `終端 ${before.status} から動いた`);
      }
      if (op.kind === "cancel") assert.deepEqual(run.outcome, { kind: "cancelled", code: null });
      assert.equal(run.id, before.id);
      assert.equal(run.organizationId, before.organizationId);
      assert.equal(run.userId, before.userId);
    }
  }), fuzzOptions({ numRuns: 500 }));
});

test("精算確認待ちの解決は保存済みの結果参照を上書きせず、完了・取消を失敗にしない", () => {
  fc.assert(fc.property(
    fc.constantFrom(...RUN_STATUSES),
    fc.constantFrom(...RESOLUTIONS),
    fc.option(fc.constantFrom("result-1", "result-2"), { nil: null }),
    fc.constantFrom("result-1", "result-2", " "),
    (status, kind, committed, offered) => {
      const run = runIn(status, { settlementStatus: "reconciliation_pending", resultReference: committed });
      const result = attempt(() => resolveRunReconciliation(run, resolution(kind, offered)));
      if (!result.ok) return;
      const settled = result.value;
      assert.equal(settled.settlementStatus, "settled");
      if (committed !== null) assert.equal(settled.resultReference, committed);
      if (kind === "failed") assert.equal(["succeeded", "cancelled"].includes(status), false);
      if (kind === "succeeded") {
        assert.equal(settled.status, "succeeded");
        assert.notEqual(settled.resultReference.trim(), "");
      }
      if (kind === "cancelled") assert.equal(status, "cancelled");
    },
  ), fuzzOptions({ numRuns: 500 }));
});

test("精算確認待ちでない実行は解決できない", () => {
  fc.assert(fc.property(fc.constantFrom(...RUN_STATUSES), fc.constantFrom("not_started", "settled"), fc.constantFrom(...RESOLUTIONS), (status, settlementStatus, kind) => {
    assert.throws(() => resolveRunReconciliation(runIn(status, { settlementStatus }), resolution(kind)), /not pending reconciliation/u);
  }), fuzzOptions({ numRuns: 100 }));
});
