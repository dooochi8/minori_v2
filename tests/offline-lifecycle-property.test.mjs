import assert from "node:assert/strict";
import test from "node:test";
import { setImmediate as nextTurn } from "node:timers/promises";

import fc from "fast-check";

import { fuzzOptions } from "./helpers/fuzz-runs.mjs";
import { withSignedInDevice } from "./helpers/signed-in-device.mjs";

const timing = {
  ticketFrom: fc.constantFrom("at_start", "just_before", "none"),
  turnsBefore: fc.oneof(fc.constant(0), fc.integer({ min: 0, max: 12 })),
};
const step = fc.oneof(
  fc.record({ kind: fc.constant("clear"), userId: fc.constantFrom("user-a", "user-b", undefined), ...timing }),
  fc.record({ kind: fc.constant("activate"), userId: fc.constantFrom("user-a", "user-b"), ...timing }),
);

async function run(lifecycle, ticketAtStart, steps) {
  const results = [];
  for (const { kind, userId, ticketFrom, turnsBefore } of steps) {
    let ticket = ticketFrom === "at_start" ? ticketAtStart : undefined;
    for (let turn = 0; turn < turnsBefore; turn += 1) await nextTurn();
    if (ticketFrom === "just_before") ticket = (await lifecycle.captureTicket()).ticket;
    results.push(kind === "clear" ? lifecycle.clearForLogout(userId, ticket) : lifecycle.activate(userId, ticket));
  }
  return Promise.all(results);
}

function signedInAfterClear(steps, results, userId) {
  const lastClear = steps.findLastIndex((entry) => entry.kind === "clear" && entry.userId === userId);
  return lastClear === -1 || steps.some((entry, index) =>
    index > lastClear && entry.kind === "activate" && entry.userId === userId && results[index].ok);
}

test("後片付けとログインがどの順で重なっても、後片付けした利用者を残さず、印と園の選択は端末の利用者と一致する", async () => {
  await fc.assert(fc.asyncProperty(fc.array(step, { minLength: 1, maxLength: 5 }), (steps) =>
    withSignedInDevice("cleanup-any-order", async ({ lifecycle, ticket, onDevice }) => {
      const results = await run(lifecycle, ticket, steps);
      const left = await onDevice();
      if (left.activeUserId !== null) assert.ok(signedInAfterClear(steps, results, left.activeUserId), "後片付けした利用者が残っている");
      if (steps.at(-1).kind === "activate" && results.at(-1).ok) assert.equal(left.activeUserId, steps.at(-1).userId);
      assert.equal(left.marker, left.activeUserId !== null);
      if (left.gardenOf !== null) assert.equal(left.gardenOf, left.activeUserId);
      if (left.activeUserId !== "user-a") assert.equal(left.drafts, 0);
    })), fuzzOptions({ numRuns: 300 }));
});
