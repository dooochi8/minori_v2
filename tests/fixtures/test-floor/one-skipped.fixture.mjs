import assert from "node:assert/strict";
import { test } from "node:test";

test("足し算", () => {
  assert.equal(1 + 1, 2);
});

test("引き算", { skip: true }, () => {
  assert.equal(3 - 1, 2);
});

test("掛け算", () => {
  assert.equal(2 * 1, 2);
});
