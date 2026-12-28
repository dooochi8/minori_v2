import assert from "node:assert/strict";
import { createRequire, register } from "node:module";
import test from "node:test";

import { CORE6_FEATURES } from "../packages/contracts/dist/features.js";
import { isOrganizationUsage, USAGE_PROVIDER_COST_UNIT } from "../packages/contracts/dist/usage.js";

register(new URL("./helpers/resolve-js-extension.mjs", import.meta.url));
const { UsageRecord, UsageUnavailable } = await import("../apps/client/dist/types/app/usage/record.js");
const { formatUsageYen, labelUsageScopes, loadUsageWithMemberNames } = await import("../apps/client/dist/types/app/usage/model.js");

const clientRequire = createRequire(new URL("../apps/client/package.json", import.meta.url));
const { createElement } = clientRequire("react");
const { renderToStaticMarkup } = clientRequire("react-dom/server");
const { MemoryRouter } = clientRequire("react-router");

const USER = "user-owner-1";
const INTERNAL_WORDING = /Provider|台帳|補完|予約判断|予約予算|絶対上限|0とはみなし|0として表示せず|区別できません|確定した原価|取得基準|JST|目安/u;

const sumOf = (rows, key) => rows.length === 0 ? null : rows.reduce((total, row) => total + row[key], 0);
const usageOf = (balances) => {
  const costs = balances.filter((balance) => balance.unit === USAGE_PROVIDER_COST_UNIT);
  const usage = {
    user_id: USER,
    organization_id: "org-1",
    period: "2026-12",
    as_of: "2026-12-05T13:00:00.000Z",
    data_state: balances.length === 0 ? "not_recorded" : "recorded",
    estimated_cost_jpy_micros: sumOf(costs, "consumed_amount"),
    unsettled_reservation_jpy_micros: sumOf(costs, "held_amount"),
    balances,
    cost_lines: { warning_jpy: 1_000, stop_jpy: 3_000, version: 0, reached: null, image_reservation_jpy: null },
  };
  assert.ok(isOrganizationUsage(usage), "試験の入力は利用状況の契約を満たすこと");
  return usage;
};

const render = (usage, memberNames = new Map()) => renderToStaticMarkup(
  createElement(MemoryRouter, null, createElement(UsageRecord, { usage, userId: USER, memberNames, canChangeCostLines: false, onRefresh: () => undefined, refresh: "idle", onSessionRecheck: () => undefined })),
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

const withoutCostLines = (html) => html.replace(/<section class="[^"]*\bcost-lines\b.*?<\/section>/su, "");

test("記録がない月は、金額の欄を描かず、今月の利用額も0円とは出さない", () => {
  const whole = render(usageOf([]));
  const html = withoutCostLines(whole);
  assert.notEqual(html, whole);
  assert.match(textOf(whole), /今月の利用額（見積もり・処理中を含む） 記録なし/u);
  assert.doesNotMatch(textOf(whole), /(^|[^\d.,])0(\.\d+)? ?円/u);
  assert.doesNotMatch(textOf(html), /利用者クレジット|原価の合計|使用済み|処理中|残り/u);
  assert.doesNotMatch(html, /<dl/u);
  assert.doesNotMatch(textOf(html), /(^|[^\d.])0(\.\d+)? ?円/u);
});

test("記録がある月は、クレジットと原価を使用済み・処理中・残りの言葉で分け、原価は見込みと明示する", () => {
  const text = textOf(render(recorded));
  for (const label of ["利用枠", "使用済み", "上限", "使用済み（見込み）", "処理中", "残り", "原価の合計（見込み）", "約 2 円"]) {
    assert.ok(text.includes(label), label);
  }
  assert.match(text, /利用者への請求額ではありません/u);
  assert.match(text, /まだ使われていない AI App は表示されません/u);
});

test("記録の有無にかかわらず、内部の仕組みの言葉や区別できない事情の説明を出さない", () => {
  for (const usage of [usageOf([]), recorded]) {
    assert.doesNotMatch(textOf(render(usage)), INTERNAL_WORDING);
  }
  const unavailable = textOf(renderToStaticMarkup(createElement(UsageUnavailable, { reason: "unavailable", onRetry: () => undefined })));
  assert.match(unavailable, /利用状況を取得できません/u);
  assert.match(unavailable, /時間をおいて、もう一度取得してください。/u);
  assert.doesNotMatch(unavailable, INTERNAL_WORDING);
});

const balancesOf = (featureId, cost) => [
  { user_id: USER, feature_id: featureId, unit: "generation_credit", limit_amount: 100, held_amount: 0, consumed_amount: 1, remaining_amount: 99 },
  { user_id: USER, feature_id: featureId, unit: USAGE_PROVIDER_COST_UNIT, limit_amount: 50_000_000, held_amount: 0, consumed_amount: cost, remaining_amount: 50_000_000 - cost },
];
const headingsOf = (html) => [...html.matchAll(/<h3>([^<]+)<\/h3>/gu)].map(([, name]) => name);

test("AI App の名前はホームのカードと同じで、ホームに無い名前や内部の単位名を出さない", () => {
  for (const feature of CORE6_FEATURES) {
    const html = render(usageOf(balancesOf(feature.id, 7)));
    assert.deepEqual(headingsOf(html), [feature.name, feature.name], feature.id);
    assert.doesNotMatch(textOf(html), /generation_credit|provider_cost_jpy_micros|単位:/u, feature.id);
  }
});

test("知らない AI App の識別子はそのまま出さず、AI App とだけ書く", () => {
  const html = render(usageOf(balancesOf("future_feature", 7)));
  assert.deepEqual(headingsOf(html), ["AI App", "AI App"]);
  assert.doesNotMatch(textOf(html), /future_feature/u);
});

test("原価は円の整数で読める形にし、1 円未満を0円や小数で出さない", () => {
  const cases = [
    [null, "記録なし"], [0, "0 円"], [1, "1 円未満"], [999_999, "1 円未満"], [1_000_000, "1 円"],
    [1_000_001, "約 1 円"], [1_499_999, "約 1 円"], [1_500_000, "約 2 円"], [1_234_567_890, "約 1,235 円"],
  ];
  for (const [micros, expected] of cases) assert.equal(formatUsageYen(micros), expected, String(micros));
});

test("原価の欄は合計・処理中・上限を円で並べ、小数の円を出さない", () => {
  const text = textOf(render(usageOf(balancesOf("mail", 7))));
  assert.match(text, /原価の合計（見込み） 1 円未満/u);
  assert.match(text, /処理中の分 0 円/u);
  assert.match(text, /上限 50 円/u);
  assert.match(text, /残り 約 50 円/u);
  assert.doesNotMatch(text, /\d\.\d+ ?円/u);
});

const creditOf = (userId, featureId = "mail") => (
  { user_id: userId, feature_id: featureId, unit: "generation_credit", limit_amount: 100, held_amount: 0, consumed_amount: 1, remaining_amount: 99 }
);
const scopesOf = (html) => [...html.matchAll(/<p class="usage-scope">([^<]+)<\/p>/gu)].map(([, scope]) => scope);

test("ほかの職員の行は内部の利用者IDを出さず、園の管理と同じ名前で見分ける", () => {
  const usage = usageOf([creditOf(USER), creditOf("user-staff-2"), creditOf("user-staff-3"), creditOf(null)]);
  const html = render(usage, new Map([["user-staff-2", "山田 花子"], ["user-staff-3", "佐藤 次郎"]]));
  assert.deepEqual(scopesOf(html), ["あなた", "山田 花子", "佐藤 次郎", "園共通"]);
  assert.doesNotMatch(textOf(html), /user-staff|ユーザーID/u);
});

test("名前を取れない職員は「ほかの職員 N」で、同じ人は同じ番号になる", () => {
  const usage = usageOf([creditOf("user-staff-2"), creditOf("user-staff-3"), creditOf("user-staff-2", "nurie")]);
  const html = render(usage);
  assert.deepEqual(scopesOf(html), ["ほかの職員 1", "ほかの職員 2", "ほかの職員 1"]);
  assert.doesNotMatch(textOf(html), /user-staff|ユーザーID/u);
});

test("同じ名前の職員が2人いるときは番号を添えて見分け、名前の分かる人と分からない人が混ざっても番号は別に数える", () => {
  const usage = usageOf([creditOf("user-staff-2"), creditOf("user-staff-3"), creditOf("user-staff-4"), creditOf("user-staff-5")]);
  const html = render(usage, new Map([["user-staff-2", "鈴木"], ["user-staff-4", "鈴木"], ["user-staff-5", "田中"]]));
  assert.deepEqual(scopesOf(html), ["鈴木（1）", "ほかの職員 1", "鈴木（2）", "田中"]);
});

test("職員の名前を取れなかったときは、ほかの職員の行があれば番号で出している理由と再読み込みを伝える", () => {
  const missing = "職員の名前を取得できなかったため、ほかの職員は番号で表示しています。";
  assert.ok(textOf(render(usageOf([creditOf(USER), creditOf("user-staff-2")]), null)).includes(missing));
  assert.ok(!textOf(render(usageOf([creditOf(USER), creditOf(null)]), null)).includes(missing), "自分と園共通だけなら出さない");
  assert.ok(!textOf(render(usageOf([creditOf("user-staff-2")]), new Map())).includes(missing), "一覧を取れて名前がないだけなら出さない");
});

test("番号は利用の並びでなく利用者ごとに決まり、行の順が変わっても同じ人は同じ番号になる", () => {
  const before = scopesOf(render(usageOf([creditOf("user-staff-3"), creditOf("user-staff-2", "nurie")])));
  const after = scopesOf(render(usageOf([creditOf("user-staff-2"), creditOf("user-staff-3", "nurie")])));
  assert.deepEqual(before, ["ほかの職員 2", "ほかの職員 1"]);
  assert.deepEqual(after, ["ほかの職員 1", "ほかの職員 2"]);
});

const ORG = "org-1";
const membersBody = { userId: USER, organizationId: ORG, members: [
  { membershipId: "membership-2", userId: "user-staff-2", name: "山田 花子", email: "staff2@example.test", role: "member", status: "active" },
] };
const loaderRequest = (membersResponse, usageResponse = () => new Response(JSON.stringify(usageOf([creditOf("user-staff-2")])), { status: 200 })) =>
  async (input) => String(input).endsWith(`/organizations/${ORG}/management/members`) ? membersResponse() : usageResponse();

test("利用状況と職員の一覧を同じ園・同じ利用者で読み、名前の対応を渡す", async () => {
  const paths = [];
  const request = async (input, init) => {
    paths.push([String(input), init.cache]);
    return loaderRequest(() => new Response(JSON.stringify(membersBody), { status: 200 }))(input);
  };
  const result = await loadUsageWithMemberNames(ORG, USER, new AbortController().signal, request);
  assert.equal(result.kind, "ready");
  assert.deepEqual([...result.memberNames], [["user-staff-2", "山田 花子"]]);
  assert.deepEqual(paths.sort(), [
    [`/api/v1/organizations/${ORG}/management/members`, "no-store"],
    [`/api/v1/organizations/${ORG}/usage`, "no-store"],
  ]);
});

test("職員の一覧だけが失敗・拒否・別人の応答なら、利用状況は出して名前なし（null）にし、ログアウト扱いにしない", async () => {
  for (const members of [
    () => new Response("", { status: 503 }),
    () => new Response("", { status: 401 }),
    () => new Response("", { status: 403 }),
    () => new Response(JSON.stringify({ ...membersBody, userId: "user-other" }), { status: 200 }),
  ]) {
    const result = await loadUsageWithMemberNames(ORG, USER, new AbortController().signal, loaderRequest(members));
    assert.equal(result.kind, "ready");
    assert.equal(result.memberNames, null);
  }
});

test("利用状況が読めないときは職員の一覧に関係なく利用状況の結果を返す", async () => {
  const ok = () => new Response(JSON.stringify(membersBody), { status: 200 });
  for (const [status, kind] of [[401, "unauthorized"], [403, "forbidden"], [500, "unavailable"]]) {
    const result = await loadUsageWithMemberNames(ORG, USER, new AbortController().signal, loaderRequest(ok, () => new Response("", { status })));
    assert.deepEqual(result, { kind });
  }
});

test("読み込みを中止したら、職員の一覧だけの中止でも結果を返さず中止として失敗する", async () => {
  const controller = new AbortController();
  const aborting = loaderRequest(() => {
    controller.abort();
    throw new DOMException("aborted", "AbortError");
  });
  await assert.rejects(loadUsageWithMemberNames(ORG, USER, controller.signal, aborting), { name: "AbortError" });
});

test("画面の決まった言葉と同じ・紛らわしい名前の職員には番号を添え、あなた・園共通・番号の人と取り違えない", () => {
  const usage = usageOf([creditOf(USER), creditOf(null), creditOf("user-staff-2"), creditOf("user-staff-3"), creditOf("user-staff-4")]);
  const names = new Map([["user-staff-2", "あなた"], ["user-staff-3", "園共通"], ["user-staff-4", "ほかの職員 1"]]);
  const { rows, namesMissing } = labelUsageScopes(usage.balances, USER, names);
  assert.deepEqual(rows.map((row) => row.scope), ["あなた", "園共通", "あなた（1）", "園共通（1）", "ほかの職員 1（1）"]);
  assert.equal(namesMissing, false);
});
