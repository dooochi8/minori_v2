# Usage整合診断（HIRANO-376）

関連要件・Test ID: `REQ-COST-01`、`REQ-COST-03`、`T-COST-01`。

`apps/api/src/domain/usage/reconciliation.ts` は、信頼済みの内部callerが
指定した **園（organization）×本人（user）×AI App（feature）×JST月** を読み取り、
不変のUsage記録と `quota_balances` のprojectionを比較するためのread-only adapterである。
HTTP router、UI、Provider、課金、台帳の修正処理には接続していない。

## 読み取る正本とprojection

同一のD1 read batchで次の4系統を取得する。

- `quota_reservations`: pending／settled／released／reconcile の予約状態とhold、消費量
- `usage_event_receipts`: source eventの不変receipt。予約に紐づくreceiptだけを対象にする
- `usage_ledger`: user creditとconfirmed Provider costの追記台帳
- `quota_balances`: 園・本人・AI App・JST月・単位ごとのlimit／held／consumed projection

各ソースは `maxRecords`（既定100、最大1,000）で上限を持つ。上限の1件先まで読み、
上限を超えたソースは切り詰めて `status: "partial"` と
`READ_LIMIT_REACHED` を返す。部分集計を整合済みとは扱わない。

## 整合判定

金額・数量はSQL側で `CAST(... AS TEXT)` として読み、内部では `bigint`、結果では10進文字列を使う。
そのためJavaScriptのsafe integerを超える値を丸めない。DBエラー、想定外の行形状、状態値、
整数表現は `ok: false`（`database_unavailable` または `corrupt_state`）でfail closedする。

単位ごとに次を確認する。

- `held`: 予約行のhold合計と `quota_balances.held_amount`
- user creditの`consumed`: 予約の`consumed_user_credits`、台帳の`user_credit.quantity`、projection
- Provider costの`consumed`: 台帳の`provider_cost.jpy_cost_micros`とprojection
- `held + consumed <= limit`
- `consumed_user_credits <= reserved_user_credits` を全状態で確認し、状態列だけでなく
  `state_json.processedSourceEvents` と `source_event_fingerprint` の正本も検査すること
- reservationの状態、Provider Usage状態、意図したdispositionが状態機械と一致すること
- reservationのsource eventとreceiptの所有reservation・fingerprintが一致すること
- ledgerは対象reservationを起点に取得し、非正規化された園・本人・AI App・run・JST月と
  reservationのscope、receiptの所有、`["usage-ledger-source", receiptKey, kind]` の正規source keyを照合すること

reserve時のreceiptや、unknownからreconcileするまでの中間receiptのように、正本stateに存在するが
ledgerから直接参照されないreceiptは正常な遷移として扱う。stateに存在しない孤立receiptだけを
`RECEIPT_NOT_IN_RESERVATION_STATE` として診断する。

データが存在しない場合は `not_recorded` とし、ゼロ補完しない。projectionだけが存在する場合は
`partial` と `SOURCE_NOT_RECORDED` を返す。immutable sourceがあるのにprojectionがない場合は
`BALANCE_NOT_RECORDED` として `inconsistent` を返す。

## 状態の扱い

`report.lifecycle` に状態別の件数と整数文字列合計を残す。

- `pending`: user／Providerのholdを維持し、台帳行はまだ許可しない
- `settled`: user creditとconfirmed Provider costの台帳行を要求する
- `released`: user creditは消費せず、confirmed Provider costがあれば台帳へ残す
- `reconcile`／`provider_usage_state=unknown`: Provider holdを保持し、`needs_reconciliation` とする

`needs_reconciliation` は異常修復の成功ではなく、Provider Usageの照合待ちを明示する状態である。
この診断は台帳、receipt、reservation、projectionを更新せず、自動修復、補正、再計算、請求照合を行わない。

## 呼び出し例

```ts
import { createJstMonthlyPeriod } from "./index.js";
import { createUsageReconciliationReader } from "./reconciliation.js";

const reader = createUsageReconciliationReader(database);
const result = await reader.read({
  organizationId: "garden-a",
  userId: "owner-a",
  featureId: "mail",
  period: createJstMonthlyPeriod(2026, 9),
});

if (!result.ok) {
  // database_unavailable / corrupt_state / invalid_input を成功扱いしない
  return result;
}
// result.report.status は consistent だけを完全な整合として扱う。
```

## 検証範囲と未接続Gate

`apps/api/tests/usage-reconciliation.test.mjs` はMiniflareのlocal D1と合成データで、pending／settled／
released／unknownからconfirmedへのreconcile／projection差分／消費上限逸脱／receipt所有と正本state／
ledger scope混入／scope未取得／上限partial／DB失敗／壊れたstate／JST月入力／大整数を確認する。

未接続の範囲はremote D1、複数Worker同時実行、実Provider請求、台帳からのprojection再構築、
HTTP公開、UI/E2E、自動修復である。これらをこの診断の成功条件へ含めない。
