import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";

import { isOrganizationUsage, USAGE_PROVIDER_COST_UNIT } from "../packages/contracts/dist/usage.js";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
const { UsageRecord } = await import("../apps/client/dist/types/app/usage/record.js");
const { RemainingRing, formatRemainingShare } = await import("../apps/client/dist/types/app/usage/remaining-ring.js");

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { createElement } = clientRequire("react");
const { renderToStaticMarkup } = clientRequire("react-dom/server");
const { MemoryRouter } = clientRequire("react-router");

const USER = "user-owner-1";
const textOf = (html) => html.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ");
const ring = (remaining, limit) => renderToStaticMarkup(createElement(RemainingRing, { remaining, limit }));
const dashOf = (html) => /stroke-dasharray="([^"]+)"/u.exec(html)?.[1];

const balance = (featureId, unit, limit, held, consumed) => ({
  user_id: USER, feature_id: featureId, unit, limit_amount: limit, held_amount: held, consumed_amount: consumed,
  remaining_amount: Math.max(0, limit - held - consumed),
});

test("利用状況の各カードに、残りの割合を輪と数字で並べて出す", () => {
  const balances = [
    balance("mail", "credit", 100, 2, 10),
    balance("mail", USAGE_PROVIDER_COST_UNIT, 50_000_000, 0, 1_500_000),
  ];
  const usage = {
    user_id: USER, organization_id: "org-1", period: "2026-12", as_of: "2026-12-05T13:00:00.000Z", data_state: "recorded",
    estimated_cost_jpy_micros: 1_500_000, unsettled_reservation_jpy_micros: 0, balances,
  };
  assert.ok(isOrganizationUsage(usage), "試験の入力は利用状況の契約を満たすこと");
  const html = renderToStaticMarkup(createElement(MemoryRouter, null,
    createElement(UsageRecord, { usage, userId: USER, memberNames: new Map(), onRefresh: () => undefined })));
  const cards = html.split('<li class="usage-card">').slice(1);
  assert.equal(cards.length, 2);
  assert.match(textOf(cards[0]), /残り 88%/u);
  assert.match(textOf(cards[1]), /残り 97%/u);
  for (const card of cards) assert.match(card, /<svg class="usage-ring__chart"[^>]*aria-hidden="true"/u);
});

test("輪の弧は残りの割合と同じ長さで、割合の文字は切り捨てて多く見せない", () => {
  assert.equal(dashOf(ring(88, 100)), "88 100");
  assert.equal(dashOf(ring(1, 3)), `${(1 / 3) * 100} 100`);
  assert.equal(formatRemainingShare(1, 3), "33%");
  assert.equal(formatRemainingShare(999, 1000), "99%");
  assert.equal(formatRemainingShare(100, 100), "100%");
});

test("残りがわずかなら「1%未満」と出し、0%と言い切らない", () => {
  assert.equal(formatRemainingShare(1, 1000), "1%未満");
  assert.match(textOf(ring(1, 1000)), /残り 1%未満/u);
});

test("残りがない・上限が0のときは弧を描かず0%を出し、少ない側の印を付ける", () => {
  for (const [remaining, limit] of [[0, 100], [0, 0]]) {
    const html = ring(remaining, limit);
    assert.equal(dashOf(html), undefined);
    assert.match(textOf(html), /残り 0%/u);
    assert.match(html, /data-low="true"/u);
  }
});

test("残りが2割を超えるときだけ少ない側の印を外す", () => {
  assert.match(ring(20, 100), /data-low="true"/u);
  assert.doesNotMatch(ring(21, 100), /data-low/u);
});
