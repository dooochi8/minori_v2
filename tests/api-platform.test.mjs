import assert from "node:assert/strict";
import test from "node:test";

import { systemClock } from "../apps/api/dist/platform/clock.js";
import { scheduleAfter } from "../apps/api/dist/platform/scheduler.js";

test("API scheduleAfterは指定時間後に一度だけ実行し、取消後は実行しない", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls = [];
  scheduleAfter(1000, () => calls.push("lease"));
  const cancel = scheduleAfter(1000, () => calls.push("cancelled"));
  cancel();
  t.mock.timers.tick(999);
  assert.deepEqual(calls, []);
  t.mock.timers.tick(1);
  assert.deepEqual(calls, ["lease"]);
  t.mock.timers.tick(5000);
  assert.deepEqual(calls, ["lease"]);
});

test("API systemClockは呼び出した時点の時刻を、エポックミリ秒とISO 8601で返す", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 11, 15, 9, 30, 0, 123) });
  assert.equal(systemClock.epochMs(), Date.UTC(2026, 11, 15, 9, 30, 0, 123));
  assert.equal(systemClock.isoString(), "2026-12-15T09:30:00.123Z");
  t.mock.timers.tick(1_000);
  assert.equal(systemClock.epochMs(), Date.UTC(2026, 11, 15, 9, 30, 1, 123));
  assert.equal(systemClock.isoString(), "2026-12-15T09:30:01.123Z");
});

test("API systemClockの関数は取り出して渡しても同じ時刻を返す", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 0 });
  const { epochMs, isoString } = systemClock;
  assert.equal(epochMs(), 0);
  assert.equal(isoString(), "1970-01-01T00:00:00.000Z");
});

test("API systemClockは差し替えられない", () => {
  assert.throws(() => { systemClock.epochMs = () => 0; }, TypeError);
});
