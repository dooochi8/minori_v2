import assert from "node:assert/strict";
import test from "node:test";

import fc from "fast-check";

import { createSerializedInterleaving } from "./helpers/serialized-interleaving.mjs";

function counterDatabase() {
  const state = { value: 0 };
  const io = () => new Promise((resolve) => setImmediate(resolve));
  const statement = (values = []) => ({
    bind: (...next) => statement(next),
    first: async () => { await io(); return { value: state.value }; },
    run: async () => { await io(); state.value = values[0]; return { meta: { changes: 1 } }; },
    all: async () => ({ results: [] }),
    raw: async () => [],
  });
  return { state, database: { prepare: () => statement(), batch: async () => [] } };
}

async function incrementTwice(scheduler) {
  const { state, database } = counterDatabase();
  const interleaving = createSerializedInterleaving(scheduler);
  const increment = (actor) => interleaving.launch(actor, async () => {
    const db = interleaving.database(database, actor);
    const { value } = await db.prepare("SELECT value").first();
    await db.prepare("UPDATE value").bind(value + 1).run();
  });
  await interleaving.drive([increment("a"), increment("b")]);
  return state.value;
}

test("D1 の呼び出しの順番を scheduler が決め、直列の順でも交互の順でも回る", { timeout: 10_000 }, async () => {
  const outcomes = new Set();
  await fc.assert(fc.asyncProperty(fc.scheduler(), async (scheduler) => {
    outcomes.add(await incrementTwice(scheduler));
  }), { numRuns: 50, seed: 7 });
  assert.deepEqual([...outcomes].sort(), [1, 2]);
});

test("読んでから書く2つの処理の競合を、scheduler の順番の中から見つける", { timeout: 10_000 }, async () => {
  const property = fc.asyncProperty(fc.scheduler(), async (scheduler) => {
    assert.equal(await incrementTwice(scheduler), 2);
  });
  const first = await fc.check(property, { numRuns: 50, seed: 7 });
  assert.equal(first.failed, true, "競合を見つけられなかった");
  const again = await fc.check(property, { numRuns: 50, seed: 7 });
  assert.equal(again.counterexamplePath, first.counterexamplePath);
  assert.equal(String(again.counterexample[0]), String(first.counterexample[0]));
});

test("1つの処理が D1 を同時に2つ呼んだら、止まらずに失敗する", { timeout: 10_000 }, async () => {
  const { database } = counterDatabase();
  await fc.assert(fc.asyncProperty(fc.scheduler(), async (scheduler) => {
    const interleaving = createSerializedInterleaving(scheduler);
    const parallel = interleaving.launch("a", async () => {
      const db = interleaving.database(database, "a");
      await Promise.all([db.prepare("SELECT 1").first(), db.prepare("SELECT 2").first()]);
    });
    await assert.rejects(interleaving.drive([parallel]), /同時に2つ/u);
  }), { numRuns: 5 });
});

test("処理の1つが例外で終わっても、ほかを最後まで進めてからその例外で失敗する", { timeout: 10_000 }, async () => {
  const { state, database } = counterDatabase();
  await fc.assert(fc.asyncProperty(fc.scheduler(), async (scheduler) => {
    state.value = 0;
    const interleaving = createSerializedInterleaving(scheduler);
    const failing = interleaving.launch("a", async () => {
      await interleaving.database(database, "a").prepare("SELECT").first();
      throw new Error("a が失敗した");
    });
    const writing = interleaving.launch("b", async () => {
      await interleaving.database(database, "b").prepare("UPDATE").bind(5).run();
    });
    await assert.rejects(interleaving.drive([failing, writing]), /a が失敗した/u);
    assert.equal(state.value, 5);
  }), { numRuns: 5 });
});
