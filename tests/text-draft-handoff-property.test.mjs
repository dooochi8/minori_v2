import assert from "node:assert/strict";
import test from "node:test";

import fc from "fast-check";

import { reduceTextDraftHandoff } from "../apps/client/dist/types/app/text-generation/draft-handoff.js";
import { SEISAKU_FIXTURES } from "../packages/contracts/dist/index.js";
import { fuzzOptions } from "./helpers/fuzz-runs.mjs";

const [{ draft }] = SEISAKU_FIXTURES;
const EDITS = { draft, fields: ["title", "aim"] };

test("受付不明の間に何度確かめ直しても、解除すれば前の結果に結び付いた編集へ戻る", () => {
  const client = { scope: { organizationId: "garden-1" } };
  const source = { client, runId: null, pathname: "/ai/seisaku", search: "" };
  const receipt = { target: { client, runId: "run-1", activation: Symbol("run-1") }, parentRunId: null };
  const [first, second, stale] = [Symbol("first"), Symbol("second"), Symbol("stale")];
  const accepted = reduceTextDraftHandoff(reduceTextDraftHandoff({ kind: "idle" }, { type: "begin", attempt: first, source, edits: EDITS }), { type: "accepted", attempt: first, receipt });
  const reason = fc.constantFrom("invalid", "conflict", "not_found", "unavailable", "consent_required", "no_answer");
  const event = fc.oneof(
    fc.constantFrom(second, stale).map((attempt) => ({ type: "confirm", attempt })),
    fc.record({ type: fc.constant("finished"), attempt: fc.constantFrom(second, stale), result: fc.oneof(reason.map((unconfirmed) => ({ kind: "acceptance_unknown", unconfirmed })), fc.constant({ kind: "acceptance_unknown" })) }),
    fc.constant({ type: "begin", attempt: stale, source, edits: null }),
  );
  fc.assert(fc.property(fc.array(event, { maxLength: 12 }), fc.boolean(), (events, hasPrevious) => {
    const before = hasPrevious ? accepted : { kind: "idle" };
    let state = reduceTextDraftHandoff(before, { type: "begin", attempt: second, source, edits: EDITS });
    for (const next of events) {
      state = reduceTextDraftHandoff(state, next);
      assert.deepEqual(state.edits, EDITS);
    }
    assert.deepEqual(reduceTextDraftHandoff(state, { type: "released" }), before);
  }), fuzzOptions({ numRuns: 200 }));
  assert.equal(reduceTextDraftHandoff(accepted, { type: "released" }), accepted, "待っていなければ、解除は何も変えない");
});
