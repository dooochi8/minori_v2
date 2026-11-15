import assert from "node:assert/strict";
import test from "node:test";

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
