import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";

import { USAGE_PROVIDER_COST_UNIT } from "../packages/contracts/dist/usage.js";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
const { UsageRecord, UsageUnavailable } = await import("../apps/client/dist/types/app/usage/record.js");

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { createElement } = clientRequire("react");
const { renderToStaticMarkup } = clientRequire("react-dom/server");
const { MemoryRouter } = clientRequire("react-router");

const USER = "user-owner-1";
const INTERNAL_WORDING = /Provider|台帳|補完|予約判断|予約予算|絶対上限|0とはみなし|0として表示せず|区別できません|確定した原価|取得基準|JST|目安/u;

const usageOf = (balances) => ({
  user_id: USER,
  organization_id: "org-1",
  period: "2026-12",
  as_of: "2026-12-05T13:00:00.000Z",
  data_state: balances.length === 0 ? "not_recorded" : "recorded",
  estimated_cost_jpy_micros: balances.some((balance) => balance.unit === USAGE_PROVIDER_COST_UNIT) ? 1_500_000 : null,
  unsettled_reservation_jpy_micros: balances.some((balance) => balance.unit === USAGE_PROVIDER_COST_UNIT) ? 0 : null,
  balances,
});

const render = (usage) => renderToStaticMarkup(
  createElement(MemoryRouter, null, createElement(UsageRecord, { usage, userId: USER, onRefresh: () => undefined })),
);
const textOf = (html) => html.replace(/<[^>]+>/gu, " ").replace(/\s+/gu, " ");

const recorded = usageOf([
  { user_id: USER, feature_id: "mail", unit: "credit", limit_amount: 100, held_amount: 2, consumed_amount: 10, remaining_amount: 88 },
  { user_id: USER, feature_id: "mail", unit: USAGE_PROVIDER_COST_UNIT, limit_amount: 50_000_000, held_amount: 0, consumed_amount: 1_500_000, remaining_amount: 48_500_000 },
]);

test("記録がない月は、園の状態を1文で言い切り、次の操作としてホームのAI Appへの導線を出す", () => {
  const html = render(usageOf([]));
  assert.match(html, /<h3[^>]*>この園では今月まだ AI App が使われていません<\/h3>/u);
  assert.match(textOf(html), /2026年12月の記録/u);
  assert.match(textOf(html), /AI App を使うと、今月の利用枠と原価がここに表示されます。/u);
  assert.match(html, /<a [^>]*href="\/"[^>]*>AI App を選ぶ<\/a>/u);
  assert.doesNotMatch(textOf(html), /まだ使われていない AI App は表示されません/u);
});

test("記録がない月は、金額の欄も0円も描かない", () => {
  const html = render(usageOf([]));
  assert.doesNotMatch(textOf(html), /利用者クレジット|原価の合計|使用済み|処理中|残り/u);
  assert.doesNotMatch(html, /<dl/u);
  assert.doesNotMatch(textOf(html), /(^|[^\d.])0(\.\d+)? ?円/u);
});

test("記録がある月は、クレジットと原価を使用済み・処理中・残りの言葉で分け、原価は見込みと明示する", () => {
  const text = textOf(render(recorded));
  for (const label of ["利用枠", "使用済み", "上限", "使用済み（見込み）", "処理中", "残り", "原価の合計（見込み）", "1.5 円"]) {
    assert.ok(text.includes(label), label);
  }
  assert.match(text, /利用者への請求額ではありません/u);
  assert.match(text, /まだ使われていない AI App は表示されません/u);
});

test("記録の有無にかかわらず、内部の仕組みの言葉や区別できない事情の説明を出さない", () => {
  for (const usage of [usageOf([]), recorded]) {
    assert.doesNotMatch(textOf(render(usage)), INTERNAL_WORDING);
  }
  const unavailable = textOf(renderToStaticMarkup(createElement(UsageUnavailable, { forbidden: false, onRetry: () => undefined })));
  assert.match(unavailable, /利用状況を取得できません/u);
  assert.match(unavailable, /時間をおいて、もう一度取得してください。/u);
  assert.doesNotMatch(unavailable, INTERNAL_WORDING);
});
