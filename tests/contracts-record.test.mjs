import assert from "node:assert/strict";
import test from "node:test";

import { isRecord } from "../packages/contracts/dist/record.js";

test("isRecord はプレーンオブジェクトだけを通す", () => {
  assert.equal(isRecord({}), true);
  assert.equal(isRecord({ key: "value" }), true);
  assert.equal(isRecord(Object.create(null)), true);
});

test("isRecord は配列・null・文字列・数値・undefined を通さない", () => {
  for (const value of [[], [1, 2], null, undefined, "text", "", 0, 1, true]) {
    assert.equal(isRecord(value), false, `${JSON.stringify(value)} を通した`);
  }
});
