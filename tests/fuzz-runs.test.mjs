import assert from "node:assert/strict";
import test from "node:test";

import fc from "fast-check";

import { fuzzOptions } from "./helpers/fuzz-runs.mjs";

test("FUZZ_RUNS がなければ回数も seed も渡したまま", () => {
  assert.deepEqual(fuzzOptions({ numRuns: 500 }, {}), { numRuns: 500 });
  assert.deepEqual(fuzzOptions({ numRuns: 40, examples: [[1]] }, { FUZZ_RUNS: "" }), { numRuns: 40, examples: [[1]] });
});

test("FUZZ_RUNS は倍率で、回数だけを掛ける", () => {
  assert.deepEqual(fuzzOptions({ numRuns: 500 }, { FUZZ_RUNS: "100" }), { numRuns: 50_000 });
  assert.deepEqual(fuzzOptions({ numRuns: 40, examples: [[1]] }, { FUZZ_RUNS: "3" }), { numRuns: 120, examples: [[1]] });
});

test("FUZZ_SEED を渡すと全プロパティを同じ seed で回す", () => {
  assert.deepEqual(fuzzOptions({ numRuns: 10 }, { FUZZ_RUNS: "2", FUZZ_SEED: "-42" }), { numRuns: 20, seed: -42 });
});

test("倍率と seed が整数でなければ回す前に止める", () => {
  for (const FUZZ_RUNS of ["0", "-1", "1.5", "abc", "1e3", " 2", "10001"]) {
    assert.throws(() => fuzzOptions({ numRuns: 10 }, { FUZZ_RUNS }), /FUZZ_RUNS/u, FUZZ_RUNS);
  }
  for (const FUZZ_SEED of ["x", "1.5", "4294967296", "-2147483649"]) {
    assert.throws(() => fuzzOptions({ numRuns: 10 }, { FUZZ_SEED }), /FUZZ_SEED/u, FUZZ_SEED);
  }
});

test("numRuns を渡し忘れると試行0回で合格するので止める", () => {
  for (const parameters of [{}, { examples: [[1]] }, { numRuns: 0 }, { numRuns: 1.5 }, { numRuns: "10" }]) {
    assert.throws(() => fuzzOptions(parameters, { FUZZ_RUNS: "5" }), /numRuns/u, JSON.stringify(parameters));
  }
});

test("失敗の表示に seed と反例のパスが出て、その seed で同じ反例を再生できる", () => {
  const property = () => fc.property(fc.integer({ min: 0, max: 1_000 }), (value) => value < 900);
  const failure = (options) => {
    try {
      fc.assert(property(), options);
    } catch (error) {
      return error.message;
    }
    return assert.fail("反例が出なかった");
  };
  const first = failure(fuzzOptions({ numRuns: 10 }, { FUZZ_RUNS: "100" }));
  const [, seed, path] = /\{ seed: (-?\d+), path: "([\d:]+)"/u.exec(first) ?? assert.fail(first);
  assert.match(first, /Counterexample: \[900\]/u);
  assert.equal(failure(fuzzOptions({ numRuns: 10 }, { FUZZ_RUNS: "100", FUZZ_SEED: seed })), first);
  assert.match(failure({ seed: Number(seed), path }), /Counterexample: \[900\]/u);
});
