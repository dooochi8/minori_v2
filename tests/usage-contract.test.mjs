import assert from "node:assert/strict";
import test from "node:test";

import { decodeOrganizationUsage } from "../packages/contracts/dist/usage.js";

const FROM_A_NEWER_RELEASE = "stage-from-a-newer-release";
const LINES = { warning_jpy: 1_000, stop_jpy: 3_000, version: 0, reached: null, image_reservation_jpy: 48 };
const usageWith = (costLines) => ({
  user_id: "user-1", organization_id: "garden-1", period: "2026-12", as_of: "2026-12-05T13:00:00.000Z", data_state: "not_recorded",
  estimated_cost_jpy_micros: null, unsettled_reservation_jpy_micros: null, balances: [], cost_lines: costLines,
});

test("利用状況の応答は、知っている段階をそのまま読み、知らない段階だけを落とす", () => {
  for (const reached of [null, "warning", "stop"]) {
    const usage = usageWith({ ...LINES, reached });
    assert.deepEqual(decodeOrganizationUsage(usage), usage, String(reached));
  }
  assert.deepEqual(decodeOrganizationUsage(usageWith({ ...LINES, reached: FROM_A_NEWER_RELEASE })), usageWith(LINES));
});

test("知らない段階でも、欠け・型の違い・範囲外・余分な項目は読めなかったことにする", () => {
  const unknown = { ...LINES, reached: FROM_A_NEWER_RELEASE };
  for (const broken of [
    undefined, null, [], {}, ...[undefined, 1, true, "", " stop", "stop,warning", ["stop"], {}].map((reached) => ({ ...LINES, reached })),
    { ...unknown, warning_jpy: "1000" }, { ...unknown, stop_jpy: 999 }, { ...unknown, version: undefined }, { ...unknown, version: -1 },
    { ...unknown, image_reservation_jpy: 0 }, { ...unknown, addedLater: 1 },
  ]) {
    assert.equal(decodeOrganizationUsage(usageWith(broken)), null, JSON.stringify(broken));
  }
  for (const broken of [null, [], { ...usageWith(unknown), period: "2026-13" }]) {
    assert.equal(decodeOrganizationUsage(broken), null, JSON.stringify(broken));
  }
});
