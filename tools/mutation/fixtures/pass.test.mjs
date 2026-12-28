import assert from "node:assert/strict";
import test, { mock } from "node:test";

const events = [];

test("t.after は登録した順に走る", (t) => {
  t.after(() => events.push("first"));
  t.after(() => events.push("second"));
});

test("t.after は次の試験の前に終わっている", () => {
  assert.deepEqual(events, ["first", "second"]);
});

const clock = { now: () => "real" };

test("t.mock の差し替えと時計は、その試験だけに効く", (t) => {
  t.mock.method(clock, "now", () => "fake");
  t.mock.timers.enable({ apis: ["Date"], now: 0 });
  assert.equal(clock.now(), "fake");
  assert.equal(Date.now(), 0);
});

test("前の試験の差し替えは残らない", () => {
  assert.equal(clock.now(), "real");
  assert.notEqual(Date.now(), 0);
  assert.equal(mock.fn(() => 1)(), 1);
});

test("試験の道具が入れる環境変数は見えない", () => {
  assert.equal(process.env.NODE_ENV, undefined);
  assert.equal(process.env.TEST, undefined);
});

test("子の試験を待つ", async (t) => {
  let ran = false;
  await t.test("子", () => {
    ran = true;
  });
  assert.equal(ran, true);
});
