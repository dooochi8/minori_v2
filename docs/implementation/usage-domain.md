# Usage・クレジット・原価ドメイン

対象Issue: HIRANO-376

関連要件: REQ-COST-01、REQ-COST-03

対応テスト: T-COST-01、T-COST-02

当月のowner/admin向け閲覧API・Web画面と未実施の受入項目は[利用状況表示](usage-view.md)を参照。

## 実装した契約

`apps/api/src/domain/usage/index.ts` は外部SDKや永続化へ依存しない純粋なドメイン実装である。

- `createJstMonthlyPeriod` は `Asia/Tokyo` の月境界をUTC時刻へ変換し、予約期間を予約時点で固定する。予約日時は固定期間の `[start, end)` 内でなければならず、翌月に精算・照合しても期間を再計算しない。
- `calculateProviderCost` は数量、料金分子・分母、FX分子・分母を安全な整数で受け取り、中間計算に `bigint` を使う。各usage lineは `ceil(quantity × rateNumeratorNativeMicros ÷ rateDenominatorUnits)`、JPY換算は `ceil(nativeCostMicros × fxNumeratorJpyMicros ÷ fxDenominatorNativeMicros)` とする。料金版とFX版は必須で、端数は保守的に切り上げる。全usage lineは入力した単一currency建てであり、currency・単位・版の欠損や暗黙の1倍換算は許可しない。実Provider料金や承認済みプランは定義しない。
- `createUsageReservation` は利用者クレジット予約とProvider原価予約を別の整数フィールドで保持する。
- `applyUsageEvent` は `settle`、`release`、`reconcile` の状態遷移を行い、利用者クレジットとProvider原価を別種の台帳entryとして返す。
- `escalate` は、機械的失敗で終わった Attempt 1 の既知原価を台帳へ記録し、予約を `pending` のまま Attempt 2 の原価枠（`fallbackProviderCostJpyMicros`）へ置き換える（03「高品質Fallbackにも原価枠を追加予約する」）。利用者クレジットの hold は変えず、Attempt 2 の `settle`／`release` で1回だけ精算する（03「Schema修復／内部Fallback：追加消費なし」）。昇格は1予約につき1回だけで、`pending` 以外からは拒否する。予約の `reserved_provider_cost_jpy_micros` は、その時点で開いている Attempt の原価枠を表す。
- 昇格した Attempt の ID では、その予約を `settle`／`release` できない。昇格の有無は receipt の fingerprint（event の canonical JSON）の `type` で判定し、その解釈は `escalatedAttemptIds` の1か所に置く。
- 照合（`readUsageReconciliation`）は、`escalate` の receipt に結び付く Provider 原価 entry を1件だけ、`pending` と `reconcile` の予約にも認める。それ以外の entry が終端前にあれば不一致とする。`settled`／`released` では、昇格の entry を除いた終端の Provider 原価 entry がちょうど1件であることを求める。
- Provider Usage不明はゼロにせず `reconcile` とし、保守的なProvider原価予約を保持する。取消・失敗で利用者クレジットを返却しても、既知または後日照合したProvider実原価は残す。
- 処理済み業務イベントのreceipt keyと同じpayloadの再通知はno-opにする。同じkeyを異なるpayload、Run、園、利用者、機能、Attemptで再利用した場合は拒否する。1業務イベントから複数台帳行を作る場合、台帳の `sourceEventKey` と `entryId` は種別を含むJSON tuple encodingで衝突なく導出し、元receipt keyは `sourceEventReceiptKey` として別に保持する。
- 照合はUsage不明を記録した同じAttemptに限定する。Unknown記録時にProvider Request IDが既知なら同じIDだけを照合に使え、別IDやnullへの差替えを拒否する。Unknown記録時にIDがnullだった場合に限り、後日の照合で判明したIDを受け入れ、台帳entryへ引き継ぐ。
- 負数、小数、`NaN`、`Infinity`、安全整数範囲外、再計算値と不一致の原価、主体不一致、不正な状態遷移はfail closedで拒否する。

返される台帳entryは追記候補であり、既存entryの上書きを表現しない。

## local D1永続化

`apps/api/src/domain/usage/repository.ts` はD1 bindingを直接使い、純粋ドメインの予約と状態遷移を次の表へ永続化する。

`reserveWithAtomicStatements` は予約・残高Projection・receiptを作る同じ `D1.batch()` に、予約成功時だけ必要な隣接domainのstatementを追加するための狭い境界である。第6波ではAI repositoryがこの境界を使い、Run・Attempt・accepted event・dispatch outbox・Idempotency recordを同じbatchへ追加する。追加statement側の失敗もD1 batch全体をrollbackし、予約だけが残る状態を許可しない。通常の `reserve` は追加statementなしで従来どおり動作する。

第7波では同じ追加statement境界へ、AI受付のprivate `ai_run_inputs` と認可snapshot guardを渡す。入力本文はcanonical JSON、園・本人スコープ、server選択の保持期限つきでRunと同じbatchに保存され、Usage event・監査・ログへ複製しない。認可guardはSessionの期限／state version、園state version、現在membership／membership state versionをSQLで再検査するため、preflight後に所属やSessionが変わった受付はUsage予約を含めて全rollbackする。未設定のProvider／model／quotaはtransport側で503へ閉じ、Usage層は実Providerや課金を選択しない。

private inputの読取はRun ID単独では許可せず、server解決済みの園・本人scopeとcanonicalな現在時刻を条件に含める。`retention_expires_at <= now`、Runとinputのscope不一致、または入力行欠損は本文を返さず、冪等受付の再送でも202へ昇格させない。

- `quota_reservations`: 予約時点のJST期間と状態snapshot、楽観排他用version
- `quota_balances`: 園・利用者・AI App・JST期間・単位ごとの上限、予約中、消費済みProjection
- `usage_event_receipts`: 業務event keyとpayload fingerprint。再通知のno-opと異payload拒否の正本。DB triggerで更新・削除を拒否する
- `usage_ledger`: 利用者クレジットとProvider原価を分離し、Provider・model・料金版・FX版・整数原価を持つ追記行。DB triggerで更新・削除を拒否する
- `usage_ledger_quantities`: Provider原価行ごとのtoken・画像・音声・検索等の単位、数量、版付き単価入力。DB triggerで更新・削除を拒否する
- `usage_transaction_guards`: 条件付き更新0件をSQL制約エラーへ変換するbatch内guard。成功時は同じbatchで削除する

予約では利用者クレジットとProvider原価の2残高を同じD1 batchで確保する。現在値のreadとwriteを分離せず、batch内guardが予約identityの未使用、既存limitとの一致、`held + consumed + requested <= limit` を再検査する。精算・返却・照合も予約version、event key未使用、両残高の存在をguardし、予約更新、receipt、残高Projection、台帳追記を1 batchへ入れる。D1はSQLエラー時にbatch全体をrollbackするが、`changes=0`だけではrollbackしないため、guardのCHECK違反を明示的なabort条件に使う。

Provider Usage不明ではProvider原価の予約を保持し、後日の同一Attempt照合でだけ解放・台帳追記する。翌月に精算または照合しても`reserved_period_key`は予約時のJST月から変えない。Provider実原価が保守予約を超えた場合も台帳を失わないよう、確定消費Projectionは上限超過を記録できる一方、新規予約guardはその超過を含めて拒否する。

`getBalance` の数値型契約は `number` のままとし、上限・予約中・消費済みは非負の安全整数だけを返す。D1内の正確な整数がJavaScriptの安全整数範囲を超えるなど、不正または安全に表現できないProjectionは丸めて返さず、`CORRUPT_STATE` でfail closedにする。台帳への実原価保存と精算は継続し、読み取り都合で拒否・切り捨てしない。

## AI Run完了との原子接続

`D1UsageRepository.applyEventWithAtomicStatements` は通常の`applyEvent`と同じ状態機械・receipt・version guard・台帳追記を維持しながら、AI完了側の追加D1 statementsを同一batchへ積む境界である。Attempt 2 への昇格では、`escalate` event の台帳追記と同じbatchで、Provider原価の残高が上限（園の付与を含む）を超えないことを guard で確かめる。超える場合は `QUOTA_EXCEEDED` で何も確定しない。第8波では、dispatch leaseの有効性、Run／Attemptの主体、結果private row、outbox完了、Run終端eventをUsageのsettle／releaseと同じbatchで確定する。途中の結果保存、Attempt、Run、台帳のどれかが失敗した場合は全体をrollbackし、Usageだけを先に確定させない。

成功時の既知UsageはRunを`succeeded／settled`へ進める。成果物が確定してProvider Usageが不明なときは、Runを`succeeded／reconciliation_pending`にして結果を返し、予約原価は`reconcile`へ残す。既知の失敗Usageと安全上の拒否は利用者枠を返して`failed`へ進める。後日の`reconcileRun`は元のAttemptとProvider request IDに限定し、同じUsage event receiptを二重適用せず、再dispatchや二重消費を発火しない。未知Usageを0へ置換する補償処理、期限切れleaseからの無条件再実行、実Provider／課金連携はこの実装に含めない。

dispatch結果不明・lease期限切れも、AI行だけでなくUsageを同じbatchで`reconcile`へ移す。未保存の結果を成功としてクレジット精算せず、利用者枠を戻した上で未知原価holdを維持する。結果本文の保持期限はUsage照合の期限ではなく、本文が取得期限を過ぎても実費の照合とhold解放を行える。Provider照会job・本文purge jobは未実装であり、ここでは保存済みmetadataを使うlocalの精算境界だけを検証する。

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

`apps/api/tests/usage-repository.test.mjs` はMiniflareのlocal D1と合成データだけを使い、予約の永続化、同一key再通知、同時予約の上限競合、精算対返却、部分保存失敗のrollback、Usage不明の後日照合、JST月跨ぎ、園・利用者・AI App単位の台帳集計を検証する。

## 未接続・未実施のGate

この実装だけでは、REQ-COST-01／REQ-COST-03またはPhase 0受入の完了を意味しない。AIのローカル永続受付、dispatch claim、終端結果、Usage精算、照合、GET／SSE read projectionを追加したが、次は後続統合と実環境試験が必要である。

- remote D1と複数Worker／複数リージョンでの同時予約、精算・取消競合、クラッシュ復旧
- 台帳からのProjection再構築Jobと、remote D1 backup／recovery手順
- Worker/API公開mount、Provider Request ID照会job、認可・監査の本番接続、実Provider Usage・請求照合との接続
- 実Provider／Queue／課金は未接続。HTTP transportはserver側でfingerprintを生成し、実Session Cookie・現在membershipのpreflightとD1内のatomic guardへ接続済みだが、標準アプリはserver config未設定の503のままであり、remote D1の受入を代替しない
- 実料金表の承認、運用上限、課金プラン、決済
- T-COST-01の実Provider請求・実台帳照合と、T-COST-02のremote D1並行実行試験

local D1の検証はremote D1や実Providerの受入を代替しない。第6〜8波はAI Run・枠予約・dispatch outbox・private input／resultの原子保存と認可guardを検証し、`service-auth-integration.test.mjs`でローカルHTTP mountと実Cookieも確認するが、実Providerのexactly-once、remote D1のクラッシュ復旧を合格扱いにしてはならない。
