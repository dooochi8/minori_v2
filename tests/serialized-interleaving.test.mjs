import assert from "node:assert/strict";
import test from "node:test";

import fc from "fast-check";

import { createSerializedInterleaving } from "./helpers/serialized-interleaving.mjs";

function counterDatabase() {
  const state = { value: 0, inFlight: 0, maxInFlight: 0 };
  const io = async () => {
    state.inFlight += 1;
    state.maxInFlight = Math.max(state.maxInFlight, state.inFlight);
    await new Promise((resolve) => setImmediate(resolve));
    state.inFlight -= 1;
  };
  const statement = (values = []) => ({
    values,
    bind: (...next) => statement(next),
    first: async () => { await io(); return { value: state.value }; },
    run: async () => { await io(); state.value = values[0]; return { meta: { changes: 1 } }; },
    all: async () => { await io(); return { results: [{ value: state.value }] }; },
    raw: async () => { await io(); return [[state.value]]; },
  });
  const batch = async (statements) => {
    await io();
    for (const item of statements) state.value = item.values[0];
    return statements.map(() => ({ meta: { changes: 1 } }));
  };
  return { state, database: { prepare: () => statement(), batch } };
}

const READS = {
  first: async (statement) => (await statement.first()).value,
  all: async (statement) => (await statement.all()).results[0].value,
  raw: async (statement) => (await statement.raw())[0][0],
};
const WRITES = {
  run: (db, value) => db.prepare("UPDATE value").bind(value).run(),
  batch: (db, value) => db.batch([db.prepare("UPDATE value").bind(value)]),
};

async function incrementTwice(scheduler, { read = "first", write = "run" } = {}) {
  const { state, database } = counterDatabase();
  const interleaving = createSerializedInterleaving(scheduler);
  const increment = (actor) => interleaving.launch(actor, async () => {
    const db = interleaving.database(database, actor);
    const value = await READS[read](db.prepare("SELECT value"));
    await WRITES[write](db, value + 1);
  });
  await interleaving.drive([increment("a"), increment("b")]);
  return state;
}

test("D1 の呼び出しの順番を scheduler が決め、直列の順でも交互の順でも回る", { timeout: 10_000 }, async () => {
  const read = fc.constantFrom(...Object.keys(READS));
  const write = fc.constantFrom(...Object.keys(WRITES));
  const outcomes = new Map();
  await fc.assert(fc.asyncProperty(fc.scheduler(), read, write, async (scheduler, readKind, writeKind) => {
    const state = await incrementTwice(scheduler, { read: readKind, write: writeKind });
    assert.equal(state.maxInFlight, 1, "2つの D1 の呼び出しが同時に進んだ");
    const key = `${readKind}+${writeKind}`;
    outcomes.set(key, new Set([...(outcomes.get(key) ?? []), state.value]));
  }), { numRuns: 200, seed: 7 });
  for (const readKind of Object.keys(READS)) {
    for (const writeKind of Object.keys(WRITES)) {
      assert.deepEqual([...(outcomes.get(`${readKind}+${writeKind}`) ?? [])].sort(), [1, 2], `${readKind}+${writeKind}`);
    }
  }
});

test("読んでから書く2つの処理の競合を、scheduler の順番の中から見つける", { timeout: 10_000 }, async () => {
  const property = fc.asyncProperty(fc.scheduler(), async (scheduler) => {
    assert.equal((await incrementTwice(scheduler)).value, 2);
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

test("同じ名前を2回 launch したり、launch の外で D1 を呼んだりしたら失敗する", { timeout: 10_000 }, async () => {
  const { database } = counterDatabase();
  await fc.assert(fc.asyncProperty(fc.scheduler(), async (scheduler) => {
    const interleaving = createSerializedInterleaving(scheduler);
    const first = interleaving.launch("a", async () => {});
    await assert.rejects(interleaving.launch("a", async () => {}), /2回 launch/u);
    await interleaving.drive([first]);
    await assert.rejects(interleaving.database(database, "a").prepare("SELECT").first(), /launch の外/u);
  }), { numRuns: 5 });
});
