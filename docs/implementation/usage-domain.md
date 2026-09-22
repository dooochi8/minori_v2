# Usage・クレジット・原価ドメイン

対象Issue: HIRANO-376

関連要件: REQ-COST-01、REQ-COST-03

対応テスト: T-COST-01、T-COST-02

## 実装した契約

`apps/api/src/domain/usage/` は外部SDKや永続化へ依存しない純粋なドメイン実装である。

- `createJstMonthlyPeriod` は `Asia/Tokyo` の月境界をUTC時刻へ変換し、予約期間を予約時点で固定する。予約日時は固定期間の `[start, end)` 内でなければならず、翌月に精算・照合しても期間を再計算しない。
- `calculateProviderCost` は数量、料金分子・分母、FX分子・分母を安全な整数で受け取り、中間計算に `bigint` を使う。各usage lineは `ceil(quantity × rateNumeratorNativeMicros ÷ rateDenominatorUnits)`、JPY換算は `ceil(nativeCostMicros × fxNumeratorJpyMicros ÷ fxDenominatorNativeMicros)` とする。料金版とFX版は必須で、端数は保守的に切り上げる。全usage lineは入力した単一currency建てであり、currency・単位・版の欠損や暗黙の1倍換算は許可しない。実Provider料金や承認済みプランは定義しない。
- `createUsageReservation` は利用者クレジット予約とProvider原価予約を別の整数フィールドで保持する。
- `applyUsageEvent` は `settle`、`release`、`reconcile` の状態遷移を行い、利用者クレジットとProvider原価を別種の台帳entryとして返す。
- Provider Usage不明はゼロにせず `reconcile` とし、保守的なProvider原価予約を保持する。取消・失敗で利用者クレジットを返却しても、既知または後日照合したProvider実原価は残す。
- 処理済み業務イベントのreceipt keyと同じpayloadの再通知はno-opにする。同じkeyを異なるpayload、Run、園、利用者、機能、Attemptで再利用した場合は拒否する。1業務イベントから複数台帳行を作る場合、台帳の `sourceEventKey` と `entryId` は種別を含むJSON tuple encodingで衝突なく導出し、元receipt keyは `sourceEventReceiptKey` として別に保持する。
- 照合はUsage不明を記録した同じAttemptに限定する。Unknown記録時にProvider Request IDが既知なら同じIDだけを照合に使え、別IDやnullへの差替えを拒否する。Unknown記録時にIDがnullだった場合に限り、後日の照合で判明したIDを受け入れ、台帳entryへ引き継ぐ。
- 負数、小数、`NaN`、`Infinity`、安全整数範囲外、再計算値と不一致の原価、主体不一致、不正な状態遷移はfail closedで拒否する。

返される台帳entryは追記候補であり、既存entryの上書きを表現しない。永続層は `sourceEventKey` 等へ一意制約を置き、予約状態と台帳追記を同一トランザクションで扱う必要がある。

## 合成データでの検証

`tests/usage-domain.test.mjs` は実料金、実利用者、外部APIを使わず、次を検証する。

- 版付き整数料金・FX計算、切り上げ、overflowと不正数値の拒否
- JST月初・月末・年跨ぎと、翌月照合時の予約期間維持
- 予約日時の期間外拒否と、台帳source key・entry IDの衝突回避
- 利用者クレジット、Provider原価、予約の分離
- 成功精算、取消返却、Usage不明、後日照合の状態遷移
- 取消後のProvider実原価保持
- 同一source event再通知のno-opと、key再利用・主体不一致の拒否
- Unknown時に既知のProvider Request IDを差し替える照合の拒否と、元nullからの後日確定
- 終端後の別イベント、過剰消費、改ざん原価の拒否

## 未接続・未実施のGate

この実装だけでは、REQ-COST-01／REQ-COST-03またはPhase 0受入の完了を意味しない。次は後続統合と実環境試験が必要である。

- D1の台帳・予約Schema、一意制約、原子的な残枠取得、トランザクション、再構築可能なProjection
- 複数Worker／複数インスタンスの同時予約、精算・取消競合、部分保存失敗、クラッシュ復旧
- Worker/API、Run・Attempt、Provider Request ID、認可、監査、実Provider Usage・請求照合との接続
- 実料金表の承認、運用上限、課金プラン、決済
- T-COST-01の実台帳照合と、T-COST-02のD1並行実行・月跨ぎ・重複callback試験

純粋関数のsource event冪等性は、永続DBでの一意性や複数インスタンス競合安全性を代替しない。
