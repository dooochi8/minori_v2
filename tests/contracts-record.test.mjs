import assert from "node:assert/strict";
import test from "node:test";

import { isRecord } from "../packages/contracts/dist/record.js";

test("isRecord は配列と null を除くオブジェクトを通す", () => {
  for (const value of [{}, { key: "value" }, Object.create(null), new Date(0), new Map()]) {
    assert.equal(isRecord(value), true);
  }
});

test("isRecord は配列・null・undefined・文字列・数値・真偽値・関数を通さない", () => {
  for (const value of [[], [1, 2], null, undefined, "text", "", 0, 1, true, () => ({})]) {
    assert.equal(isRecord(value), false, `${String(value)} を通した`);
  }
});
