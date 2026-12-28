import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";

import { isOrganizationUsage, USAGE_PROVIDER_COST_UNIT } from "../packages/contracts/dist/usage.js";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
const { UsageRecord } = await import("../apps/client/dist/types/app/usage/record.js");
const { RemainingRing } = await import("../apps/client/dist/types/app/usage/remaining-ring.js");
const { remainingGauge } = await import("../apps/client/dist/types/app/usage/model.js");

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { createElement } = clientRequire("react");
const { renderToStaticMarkup } = clientRequire("react-dom/server");
const { MemoryRouter } = clientRequire("react-router");

const USER = "user-owner-1";
const textOf = (html) => html.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ");
const ring = (remaining, limit) => renderToStaticMarkup(createElement(RemainingRing, { gauge: remainingGauge(remaining, limit) }));
const hasArc = (html) => /class="usage-ring__value"/u.test(html);

const balance = (featureId, unit, limit, held, consumed) => ({
  user_id: USER, feature_id: featureId, unit, limit_amount: limit, held_amount: held, consumed_amount: consumed,
  remaining_amount: Math.max(0, limit - held - consumed),
});

test("利用状況の各カードに、残りの割合を輪と数字で並べて出し、輪の図は読み上げに出さない", () => {
  const balances = [
    balance("mail", "credit", 100, 2, 10),
    balance("mail", USAGE_PROVIDER_COST_UNIT, 100_000_000, 0, 71_000_000),
  ];
  const usage = {
    user_id: USER, organization_id: "org-1", period: "2026-12", as_of: "2026-12-05T13:00:00.000Z", data_state: "recorded",
    estimated_cost_jpy_micros: 71_000_000, unsettled_reservation_jpy_micros: 0, balances,
    cost_lines: { warning_jpy: 1_000, stop_jpy: 3_000, version: 0, reached: null, image_reservation_jpy: null },
  };
  assert.ok(isOrganizationUsage(usage), "試験の入力は利用状況の契約を満たすこと");
  const html = renderToStaticMarkup(createElement(MemoryRouter, null,
    createElement(UsageRecord, { usage, userId: USER, memberNames: new Map(), canChangeCostLines: false, onRefresh: () => undefined, refresh: "idle", onSessionRecheck: () => undefined })));
  const cards = [...html.matchAll(/<li\b[^>]*class="[^"]*\busage-card\b[^"]*"[^>]*>(.*?)<\/li>/gsu)].map(([, body]) => body);
  assert.equal(cards.length, 2);
  assert.match(textOf(cards[0]), /残り 88%/u);
  assert.match(textOf(cards[1]), /残り 29%/u);
  for (const card of cards) {
    assert.ok(hasArc(card));
    assert.match(card, /<svg\b[^>]*class="usage-ring__chart"[^>]*aria-hidden="true"/u);
  }
});

test("割合は残りの額から整数で切り捨て、浮動小数の誤差で1つ少なく出さない", () => {
  const cases = [
    [0, 100, "0%"], [1, 100, "1%"], [19, 100, "19%"], [20, 100, "20%"], [21, 100, "21%"], [29, 100, "29%"],
    [57, 100, "57%"], [58, 100, "58%"], [99, 100, "99%"], [100, 100, "100%"], [997, 1000, "99%"], [1, 3, "33%"],
    [29_000_000, 100_000_000, "29%"], [48_500_000, 50_000_000, "97%"],
  ];
  for (const [remaining, limit, label] of cases) assert.equal(remainingGauge(remaining, limit).percentLabel, label, `${remaining}/${limit}`);
});

test("残りがわずかなら「1%未満」と出し、0%と言い切らない", () => {
  assert.equal(remainingGauge(1, 1000).percentLabel, "1%未満");
  assert.match(textOf(ring(1, 1000)), /残りわずか 1%未満/u);
  assert.ok(hasArc(ring(1, 1000)));
});

test("注意の印と「残りわずか」は表示する割合で決め、20%以下で付けて21%から外す", () => {
  for (const [remaining, limit] of [[20, 100], [200, 1000], [209, 1000], [1, 100]]) {
    const gauge = remainingGauge(remaining, limit);
    assert.equal(gauge.tone, "warn", `${remaining}/${limit}`);
    assert.equal(gauge.caption, "残りわずか", `${remaining}/${limit}`);
    assert.match(ring(remaining, limit), /data-tone="warn"/u);
  }
  for (const [remaining, limit] of [[21, 100], [210, 1000]]) {
    const gauge = remainingGauge(remaining, limit);
    assert.equal(gauge.tone, undefined, `${remaining}/${limit}`);
    assert.equal(gauge.caption, "残り");
    assert.doesNotMatch(ring(remaining, limit), /data-tone/u);
  }
});

test("残りがない・上限が0のときは弧を描かず「残り 0%」と注意の印を出す", () => {
  for (const [remaining, limit] of [[0, 100], [0, 0]]) {
    const html = ring(remaining, limit);
    assert.equal(hasArc(html), false);
    assert.match(textOf(html), /残り 0%/u);
    assert.match(html, /data-tone="warn"/u);
  }
});

test("弧の長さは残りの割合に比例し、上限を超える残りは輪いっぱいで止める", () => {
  const arc = (remaining, limit) => {
    const [drawn, full] = /stroke-dasharray="([\d.]+) ([\d.]+)"/u.exec(ring(remaining, limit)).slice(1).map(Number);
    return drawn / full;
  };
  assert.ok(Math.abs(arc(88, 100) - 0.88) < 0.001);
  assert.ok(Math.abs(arc(1, 3) - 1 / 3) < 0.001);
  assert.equal(arc(150, 100), 1);
  assert.equal(remainingGauge(150, 100).percentLabel, "100%");
});
