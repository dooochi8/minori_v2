# AI Run domain 実装契約

対象Issue: HIRANO-375

対象要件: REQ-AI-01、REQ-AI-02、REQ-AI-04、REQ-API-02、REQ-API-03

対象Test ID: T-AI-01、T-RETRY-01、T-STREAM-01、T-DISPATCH-01、T-LOG-01、T-RETENTION-01

## この実装の範囲

`apps/api/src/domain/ai/` に、外部SDKへ依存しないAI実行のドメイン契約とlocal D1永続化を実装した。加えて `apps/api/src/transport/ai-runs/router.ts` に永続済みRunの状態・確定結果取得とイベント再送、`acceptance-router.ts` に認証境界から注入される受付factoryを実装した。受付routeは既存Sessionへ接続しているが、Provider通信、Queue実行、実Usage精算、公開環境への配置は含まない。

## 第6波：ローカルD1の永続受付スライス

`apps/api/src/domain/ai/persistence.ts` に、公開HTTP routeから独立したD1 repositoryを追加した。`acceptRun` は既存のUsage予約repositoryが提供する追加statement境界を使い、Run・初回Attempt・accepted event・idempotency record・dispatch outboxを利用枠予約と同じ `D1.batch()` へ入れる。途中のoutbox失敗やQuota拒否ではAI行と予約をすべてrollbackする。

同じ園・本人・operation・Idempotency Keyの同じpayload fingerprintは、repositoryを作り直した後も同じRun／Attempt／outbox／予約を返す。本人が同じkeyを異なるpayloadで再利用した場合は拒否する。Idempotencyの正本は園×本人×operation×keyであり、別本人の同じkeyは別Runとして分離する。fingerprintの生成とSession・現在所属の事前検査は認証済みAPI transportの責務とし、第7波ではそのsnapshotをrepositoryのatomic guardでも再検査する。未認証・別園・所属失効をこのrepository単体で合格扱いにしない。

Outbox claimは条件付きguardとlease tokenで一度に一所有者だけへ渡す。Provider未呼出を確認できる固定allowlistの理由だけ、`lease_expires_at > now` の有効なleaseに限って明示的にpendingへ戻せる。期限境界・期限後のleaseは `markExpiredDispatchUnknown` で `unknown`／`reconciliation_pending` として閉じ、自動claimを止める。Provider側がexactly-onceを保証しない場合の外部二重実行・二重課金は、このrepositoryでは保証しない。

## 第7波：AI受付HTTPと入力本文の耐久保持

`apps/api/src/transport/ai-runs/acceptance-router.ts` は、既存の認証・Origin・4KiB bounded JSON readerを注入して使う受付factoryである。正本pathは `POST /organizations/{organizationId}/ai-runs`、bodyは `feature_id`、`input`、任意の `file_ids`、`Idempotency-Key` は16〜128文字である。`mail`、`seisaku`、`nurie`、`illust`、`youroku` 以外、未認証、信頼できないOrigin、予約主体・時刻・Provider・予算を含む入力は拒否する。Provider、model、quota、feature validatorは `AiAcceptanceServerConfig` のserver-owned値だけを使い、未設定または不正設定は503へ閉じる。実Provider、Queue、課金、unlimited turns、公開環境への配置はこの波に含めない。

受付前にSessionの期限・絶対期限・idle期限・確認済み状態・利用者state version、園state version、現在membershipとmembership state versionを読み、`acceptRun` のUsage予約・Run・Attempt・accepted event・Idempotency・outboxと同じD1 batch内で再検査する。snapshotがbatch中に古くなった場合はguardのCHECK違反で全体をrollbackし、202を返さない。重複keyの同一payloadだけは既存receiptを返すが、再送時も認可guardを再検査する。

HTTP入力本文は `ai_run_inputs` へcanonical JSONとしてRunと同時に保存する。表はRun FK、園ID、本人ID、本文、`retention_expires_at`、作成時刻だけを持ち、event payload・audit・log・RunReceiptへ本文を複製しない。保持期限はserverが選択し、未指定時365日、園設定候補は30/90/180/365/730日である（園設定UIは未実装）。入力schemaとfile認可は未完成のため、file_idsが非空またはfeature validatorが未設定ならfail-closedとする。`getRunInput` はprivate tableの耐久読取境界で、Run IDだけでは本文を返さず、serverが解決した園・本人scopeと現在時刻を必須にして期限切れ（境界を含む）を返さない。既存のRun状態／SSE本文投影とは別責務である。冪等再送時に本文行が欠損またはfingerprint対象本文と不一致なら202を返さず、永続状態不整合として503へ閉じる。

期限を過ぎた本文は、毎時の定時処理 `retention.expired_bodies`（`apps/api/src/domain/retention/expired-bodies.ts`、HIRANO-863）が全園まとめて物理削除する。対象と消し方は次のとおり。

| 本文 | 消し方 | 記録 |
| --- | --- | --- |
| 入力（`ai_run_inputs`） | 行を消す。AI が処理している最中（dispatch が `leased` で、`lease_expires_at` が来ていない）の入力は残し、終わった次の回で消す。実行待ち（`pending`）と、lease が切れて結果を確定できない Run の入力は待たずに消す | 同じ batch で `deletion_tombstones` に `retention_expired` を書く |
| 文章の結果（`ai_run_results`、成果物の本文もここ） | `content` を空にし、行は残す。行が期限切れの印になり、画面は消す前と同じ「期限切れ」を出す。原価の照合もこの行があることを条件にしている | 行そのもの（期限と空の本文） |
| 編集下書き（`drafts`）と保存した版（`artifact_versions`） | 行を消す。読むときの答えは期限切れの間と同じ404 | なし |
| 園内共有の写し（`shared_artifacts`） | 行を消す。解除した共有は、`retention_expires_at` と `delete_after`（解除から30日）の早い方で消す。開く・一覧・解除・再送の答えは、期限切れの間と同じ | なし（解除は `audit_logs` に残る） |

- 境目は `retention_expires_at <= 定時処理の予定時刻`（解除した共有は `delete_after` も同じ）。保持期間の変更は `retention.scheduled` が先に適用し、期限を書き換えた行だけがここで対象になる。予約だけの短縮では消えない。延長が発効して適用がまだ終わっていない園では、発効のあとに期限が来た行を残す（適用で期限が延びるため）。
- 実行待ちのまま期限が来た Run（同意の撤回や退園で実行できないものを含む）は、終わるのを待つと本文が残り続けるので、待たずに消す。期限を過ぎた入力は worker にも読めない（`getRunInput` が null）ので、実行の結果は変わらない。Run そのものは、続けて動く `retention.waiting_runs` が下の「実行できないまま期限が来た Run」のとおり失敗にする。
- 空にした結果の行は残るので、毎回の読み取りは期限切れの結果の累計に比例して増える。下書きには園と期限の索引がなく、共有の写しには `delete_after` の索引がないので、期限の前の行も読む。どれも索引を足す migration で直す（HIRANO-866）。
- 画像の実体はここでは消さない。`artifacts` は寸法と `private_files` への参照だけを持ち、本文を持たない。R2 のオブジェクトと `private_files` の行は、ファイルの削除（`domain/files/lifecycle.ts`）と公開前の画像の回収（`domain/ai/image-staging.ts`）の担当で、どちらも定時処理にはまだつながっていない。期限切れの画像は読み取り時に隠れる。
- 共有した写しは元の下書きと別の期限を持つ。延長は解除した共有の期限を延ばさないので、適用待ちのあいだ残した解除済みの共有は、適用が終わった回で消える。
- 1回の起動で各200行×3回まで消す。1回ごとに1つの batch で確定するので、途中で止まっても済んだ分は残り、次の回が続きから消す。ログには件数だけを出す。

### 実行できないまま期限が来た Run

受付のあとに外部 AI の許可の取り消し・利用者や園の停止・退園があると、Run は実行できないまま待つ。条件が戻れば（許可し直すなど）次の回に始まる。実行待ちのまま入力の保持期限が来た Run は、定時処理 `retention.waiting_runs`（`apps/api/src/domain/ai/waiting-runs.ts`、HIRANO-868、2026-12-31 本人決定）が失敗にし、利用枠の予約を返す。

- 対象は、dispatch が `pending`、Attempt が `queued`、精算が `not_started` の Run のうち、期限内の入力も、延長の適用を待っている入力も無いもの。実行できない理由は問わない。実行中（`leased`）と結果不明の Run には触らない。実行前に取り消された Run は、同じ起動で並んで動く `ai_dispatch` が期限を待たずに返却するので、ここでは扱わない（両方で扱うと競合する）。
- 期限が来た Run は `failed`（`temporary_failure`）、dispatch は `completed` にし、原価は `provider_not_called` の0で精算する。Attempt 2 を待っていた Run は、Attempt 1 の原価を台帳に残す。利用者のクレジットは消費しない。
- 1回の起動で古い順に10件まで。1回の読み取りと1つの batch で済ませるので、件数が増えても D1 の問い合わせは2回のまま。途中で取り消しや claim と競合したら batch 全体が戻り、この処理は失敗になって、次の回にやり直す。
- 読めない記録、別の Run の Attempt を指す dispatch、返却の受領記録がもうある予約、残高の行が無いか予約より少ない Run は飛ばし、ほかの Run を終わらせる。飛ばした Run の ID と理由を `WAITING_RUNS_UNCLOSABLE` に書いて（10件まで）、この処理を失敗にする（[MON-2](../monitoring.md) で知らせる）。1回に読むのは100件なので、壊れた Run が100件以上先に並ぶと、直すまで後ろは進まない。この4つに当てはまらない不整合があると batch ごと戻り、この処理の失敗として毎回出る。
- AI の設定が無い・不正な間も動く。

`ai_dispatch` の候補の列挙（`listDispatchCandidates`）は、いま実行できない Run を SQL で外す。待っている Run が何件あっても問い合わせは増えず、後ろに並んだ実行できる Run の順番もふさがない。claim のあとに条件が変わったときのために、worker は Provider を呼ぶ直前にも同じ条件を確かめる。2つの条件の一致は `apps/api/tests/waiting-runs.test.mjs` が状態の組み合わせで確かめる。

### 定時処理の D1 の予算

D1 の問い合わせは、1回の起動で50回を予算にする（`batch` は1回と数える）。無料プランの上限はこれより大きい（[確かめた値](unlimited-chat.md#前提にした事実と確かめ方)）。定時処理は、どの処理にも上限より多くたまり、実行できない Run が待っていても50回に収まる（`apps/api/tests/scheduled-query-budget.test.mjs`）。処理を足すときや上限を変えるときは、この試験の合計で決める。いまの余裕は0回なので、次に処理を足すときは、1文で済む消去を1つの `batch` にまとめて空ける。

次の Run が `ai_dispatch` の候補に残っていると、50回に足される。実行できる Run は、50回を超えてもその回に始める（開始を1時間ずつ遅らせないため。2026-12-31 本人決定）。1回の起動で処理するのは最大50件（10件ずつ。10件すべてが取り消し済みの返却か待ちへの戻しなら、続きは次の回）。

| 候補に残る Run | 1件あたり |
| --- | --- |
| 実行できる（園のキーの Claude のメール返信。1件30回・2件59回・3件88回） | 29回 |
| 実行前に取り消された | 6回 |
| lease が切れた | 5回 |
| Provider を用意できず待ちへ戻る | 14回 |

### 園と本人を指定した入力の消去

`apps/api/src/domain/ai/input-retention.ts` は、園と本人を指定して入力だけを消す、trusted internal caller向けの本文purge serviceである。本番のコードからはまだどこからも呼ばない（定時処理は上の `retention.expired_bodies` を使う）。HTTPへ接続せず、必須の園scope（任意で本人scope）、canonical UTC時刻、1〜100のlimit、不変の `run_id` keyset cursorをruntime validateする。cursorは観測した `retention_expires_at` も持つが、ページ境界は `run_id` だけを使う。保持期限がページ途中で早まり CAS が外れた run は、成功cursorの先に残して同じsweepで再選択する。ページは `(organization_id, run_id)` の索引で `run_id` 順に進み、期限条件は `retention_expires_at <= now` のまま残す。園×保持期限の既存索引は残す。`input_json`をSELECT／報告／ログへ投影しない。期限境界は `retention_expires_at <= now` である。`pending`／`leased` の dispatch、または status が `queued`／`running`／`streaming` かつ settlement が `not_started` の Run は候補にしない。終端と本文削除は、同じ D1 batch の成否で扱う。30日の取消猶予は自動期限へ足さない。

物理削除は候補取得後に、run_id・園・本人・作成時刻・現在の保持期限、現在の `ai_runs` scope、および上の未終端除外が一致する DELETE CAS でのみ行う。同じ batch で `deletion_tombstones` へ起因 `retention_expired` の行を書く。取消期限は付けない。本文は台帳へ複製しない。台帳テーブルが無い D1 では DELETE を始めない。保持期限の延長、owner変更、別園、Runとのscope不整合、同時削除はCAS敗北として本文を残す。まだ期限切れの保持短縮は同じsweepで再選択して削除する。D1の途中失敗は成功結果へ丸めず、D1適用後の応答喪失は適用結果不明として再試行可能なエラーと進捗を返す。再実行は同じcursorから安全に行える。purge対象は `ai_run_inputs` の本文行だけであり、Run／Attempt／events／idempotency／Usage／outbox／resultsは変更しない。期限後の `getRunInput` は既存readerのnull、本文欠損後の同一idempotency再送は既存契約の503を維持する。Provider／Queue／実鍵／課金／E2Eは未接続であり、`deletion_tombstones` はアカウント削除（HIRANO-730、migration 0033）が本番 migration に入れ、起因 `retention_expired` の `ai_run_input` 行も同じ表の CHECK で受ける。

### Input本文purgeとDispatchの共存検証

`apps/api/tests/ai-input-dispatch-retention.test.mjs` は、local Miniflare D1と合成Providerだけで、入力本文の物理削除がDispatchの実行・終端精算と混同されない境界を検証する。期限内本文はpurgeせずProvider成功とUsage settleを一度だけ確定する。未終端の dispatch は期限後でも本文を消さない。期限が過ぎた Run は候補に入らず、`retention.waiting_runs` が失敗にする。claim のあとに本文が読めなくなった場合は Provider を呼ばず、lease だけを pending へ戻す。このとき dispatch worker は Usage 予約を返却・精算しない。Provider実行中に期限が今へ落ちても本文行は残し、結果rowは公開・保存しない。結果保持 callback 中の sweep は leased の本文を消さず、期限内の確定は一度だけ成功する。最終 atomic guard の時刻で期限が切れた場合は、本文を残したまま unknown／`reconciliation_pending` へ閉じ、Provider原価を0へ丸めない。

完了後のpurgeは `ai_run_inputs` だけを物理削除し、Run／Attempt／event／idempotency／outbox／Usage／`ai_run_results` の正本行を変えない。結果保持期限内の確定結果は残る一方、`getRunInput` はnullになり、同一受付の冪等再送は既存の永続状態不整合mapper（HTTP 503）へ閉じる。CAS、園・本人scope、期限境界、Provider呼出回数、Usage receiptを同一fixtureで照合する。実Provider、remote／cron／Queue、実鍵、課金、E2Eは別Gateであり、この共存検証から接続しない。

domainの公開入口は `apps/api/src/domain/ai/index.ts`。`createApp` は受付factoryを `/api/v1` 配下へmountし、Better Auth Cookieから得たSessionを渡す。信頼済み設定は第2引数の `aiAcceptance` だけから渡し、通常アプリでは未設定のため503、featuresのavailableもfalseのままである。第8波では `GET /api/v1/ai-runs/:runId` と `GET /api/v1/ai-runs/:runId/events` をD1読取repositoryへ接続した。未ログインは読取前に拒否し、Run本人と現在Session・園・所属をGET時および各SSE送出前に再検査する。production用のfake repositoryは含めない。

`apps/api/tests/service-auth-integration.test.mjs` は実際に発行したローカルCookieとlocal D1を使い、未設定時の保存ゼロ、テスト専用server configでの本文・利用枠の同時保存、同じキーの再送、改ざん・Quota超過・所属停止・Session期限切れの拒否を検証する。テスト用Provider IDを保存するだけで、外部Providerは呼び出さない。

## 第8波：dispatch完了・結果保持・Usage精算

`DurableAiRepository.finalizeDispatch` は、active lease token、Run／Attemptの主体と状態、Usage eventのscopeを再検査したうえで、結果本文、outbox完了、Attempt終端、Run状態、Run event、Usageのsettle／releaseを同じD1 batchへ保存する。Provider request IDはAttemptとUsage eventで一致させ、結果参照と本文は空値・上限超過・保持期限切れを拒否する。成功結果の本文はevent payloadやログへ複製せず、`ai_run_results` のprivate rowへ保存する。表はRun FK、園・本人scope、result reference、本文、保持期限、作成時刻だけを持ち、GET時にもRun scopeと保持期限を再検査する。

Provider Usageが既知なら成功は`succeeded／settled`、失敗は`failed／settled`となり、確定eventを一度だけ追加する。成果物が確定してUsageが不明な場合は、Provider原価を0へ丸めず`succeeded／reconciliation_pending`で結果と`completed`を残し、outboxは完了として再dispatchを止める。拒否・空出力も`failed` eventで終端し、`outcome`にkindとcodeを残す。`reconcileRun` は同じAttempt・Provider request IDのUsage `reconcile`だけを受け、すでに`succeeded`のRunへは精算だけを確定し、`completed`を重ねない。lease期限切れ、token不一致、主体不一致は副作用なしで拒否し、Provider側のexactly-onceやクラッシュ直後の外部二重実行を保証しない。

`markDispatchUnknown`／`markExpiredDispatchUnknown` は、未保存の結果を成功扱いにせず、Usageの`release`（Provider Usageは`unknown`）とoutbox／Attempt／Runの照合待ちを同じbatchへ保存する。利用者枠は戻し、未知のProvider原価holdは照合まで残す。結果保存済みの成功と未知Usageを扱う境界は`finalizeDispatch`に限定する。Usageを伴わない旧`completeDispatch`は副作用なしで拒否し、期限切れworkerだけでoutboxを閉じる経路を残さない。

`createDurableAiRunReadRepository` は既存 `createAiRunRouter` のrepository実装として、Run、cursor以降のbounded event、最新sequence、`succeeded` かつ `settled` または `reconciliation_pending` の結果projectionを単一D1 batchのsnapshotから返す。GETは`outcome`も返す。SSE payloadへ結果種別は載せない。結果本文は8,192 UTF-16 code unit／64KiB byteの上限を満たす場合だけ取得する。scopeとreferenceが一致する保存済みrowの期限切れを証明できた場合、本文を取得せずserver-ownedの`resultExpired: true`を付け、認可済みGETは`result: null`を返す。この内部flagはHTTPへ返さず、row欠損や不正flagを期限切れへ読み替えない。結果保持期限を過ぎてもUsage照合・原価精算は停止しない。routerの認可callbackにはrequestごとの`CloudflareBindings`を渡し、呼出側がVerified Sessionと現在membershipを再検査する。GET／SSEはread-onlyで、切断・再接続・結果再取得から新Run、Provider実行、Usage二重精算を発火しない。

Usage repositoryの`applyEventWithAtomicStatements`は、Usage予約・receipt・残高・台帳とAI側の追加statementを単一batchへ拡張するための境界である。実Provider、Queue、課金、remote環境への配置、Provider照会jobは今回も未接続であり、合成Providerはテストだけで使う。`service-auth-integration.test.mjs`では実発行したローカルCookieと合成の完了処理を使い、永続結果GET・SSE切断／cursor再接続・別本人拒否・所属停止／Session期限失効・読取でRun/Attempt/Usage receiptが増えないことを検証する。

## 第9波：本人限定の履歴readと結果表示

履歴の正本pathは `GET /api/v1/organizations/{organizationId}/ai-runs?limit=20&cursor={opaque}` である。transportはrequestごとにVerified Sessionを取得し、Session ID・本人ID・現在の園membershipをserver-side callbackで再検査してから、D1 repositoryへ園×本人scopeを渡す。`limit` は1〜20、cursorはcanonical UTC timestampとRun IDを含むbounded opaque tokenで、重複query・不正値・repository由来の別主体projectionは400／503へ閉じる。応答は園ID・本人ID・Run状態・精算状態・結果参照・更新日時だけを返し、入力本文・生成本文・Token・Provider情報を履歴へ含めない。結果一覧は `updated_at DESC, id DESC` のkeyset paginationであり、別園・別人の同じRun IDを返さない。

HIRANO-566 で、履歴一覧（04の `listRuns`）は任意の `feature`（`mail`、`seisaku`、`nurie`、`illust`、`youroku`）と `from`・`to`（オフセット付きのdate-time）を受け付けるようにした。query名と日時の形式は会話一覧（`listConversations`）と同じ（CR-012）。`from`・`to` はUTCに正規化し、`updated_at` を `from` 以上・`to` 未満で比べる。画面はJSTの開始日の0時と、終了日の翌日の0時を送る。重複、enum外の機能、不正な日時、JSTの2000-01-01より前、`from` が `to` 以上の範囲は400 `INVALID_HISTORY_QUERY`（HIRANO-722 で04のErrorに合わせた。CR-026）にする。未知のquery名は従来どおり無視する（主体の差し替えに使わせない既存の検査を保つ）。cursorには発行時の条件を含め、条件が異なるqueryで使うと400にする。デプロイ前に発行した v1 のcursorは、条件なしの問い合わせでだけ受け付ける。transportはrepositoryの応答が本人・現在の園・条件に合うことを再確認し、合わない行が混ざれば503へ閉じる。処理状態のサーバー側の絞り込みは含めない。

既存 `GET /api/v1/ai-runs/:runId` の結果projectionには、クライアントがserver responseの `organizationId`・`userId`・`featureId` を期待値と照合できるよう主体識別子を含める。状態と確定本文は既存read repository／SSE契約を使い、本文は `succeeded && settled` の確定GETだけを正本とする。本文保持期限切れは `result: null` の明示状態として表示し、row欠損やscope不一致を期限切れへ読み替えない。

`apps/client/app/routes/runs.tsx` と `routes/run.tsx` は、現在所属園のbounded履歴を主導線にして詳細へ遷移する。詳細URLの園IDは取得済みmembershipと照合し、Session変更・園変更・遅い旧応答はAbortControllerとattempt guardで適用しない。SSEはallowlistされた状態イベントのみを観測し、通信の失敗・途中の切断・502〜504では、最後に受け取ったcursorから再接続する。新しいイベントのない再接続が90回（待ちは250・500・1000・2000ms、約3分）続くと観測を終え、終端の後と観測の終わりには認可済みGETで最終結果を確かめる。オフラインの間の失敗は数えない。409 cursorはGET再同期のあと先頭から読み直し、3回続けば観測を終える。イベントから本文を推測せず、入力・本文・TokenをStorageやログへ保存しない。queued／running／streaming／精算待ち／succeeded／failed／cancelled／期限切れ／401／403／404／503を画面上で明示し、実行開始、Provider、Queue、課金はこのread sliceから発火しない。

履歴readと結果画面は親Appへ接続済みで、実Cookie結合とローカル画面の確認範囲は `docs/verification/wave9-local-ui.md` に記録する。実Provider・実Queue・remote D1、実環境でのSSE再接続率、生成入力画面と実Providerを伴う公開環境への配置は未実施であり、local D1と合成fixtureの検証範囲を超える。

## RunとAttempt

Run状態は `queued`、`running`、`streaming`、`succeeded`、`failed`、`cancelled` の6つに固定する。許可遷移は要件の状態機械に限定し、終端状態から別状態への遷移を拒否する。同じ状態への遷移だけは冪等な読み替えとして同一Runを返す。

ユーザー再生成は `createRegeneration` で新しいRun IDを要求し、元Run IDを `parentRunId` に保存する。元Runは変更しない。内部Fallbackは `executeAiRun` の同一Run内でAttempt 2として記録し、新Runを作らない。

## Provider最小契約

Provider Adapterは次を宣言する。

- Provider IDとmodel ID
- `text`、`structured_output`、`streaming`、`image`、`audio`、`search` のCapability集合
- Run ID、Attempt番号、入力、最大出力Tokenを受ける `execute`
- `succeeded`、`repairable_failure`、`refused`、`permanent_failure`、`acceptance_unknown` の結果種別

`repairable_failure` はSchema不一致、必須項目不足、機械的制約違反、必須出典欠落、空出力、受付前と判定済みの一時障害だけを表す。安全拒否、恒久エラー、受付結果不明は別種別でありFallback対象にしない。Adapterが例外を投げた場合は、受付前と断定せず `acceptance_unknown` 相当へ閉じ、例外メッセージを結果へ複製しない。

Provider結果は実行時にもshapeを検証する。repairable reason、refusal code、恒久error code、受付不明codeは有限の承認済み値だけを受け入れる。未知のrepairable reason、未知kind、null、不正shapeは `provider_result_invalid` の受付不明へ閉じ、Fallbackしない。未知のrefusal／恒久error codeは自由文を通さず固定コードへ置換する。

`succeeded` はAdapter側でProvider原応答を検証済みの結果を表す。ただし空文字または空白だけの出力はドメイン側でも成功にせず、機械的な `empty_output` として扱う。

## 実行GateとFallback

`executeAiRun` は次を呼出側の明示契約として要求する。

- 永続受付が確定済みであること
- 主要Attemptの予算予約が確定済みであること
- 最大Attempt数が1または2であること
- 正の最大出力Token数が設定済みであること
- Attempt 2の直前にFallback追加予約を許可すること
- 有効な非空結果を永続化し、参照IDを確定すること
- 全AttemptのUsage・原価・予約／返却の精算を確定すること

主要Attemptが機械的失敗でも、最大Attempt数が1、Fallback未設定、または追加予約が拒否・結果不明ならAttempt 2を開始しない。Attempt 2の結果にかかわらずAttempt 3は作らない。主要枠予約後にCapability不足でProviderを呼ばない場合も、予約の返却／精算確認を省略せず、不明なら `reconciliation_pending` にする。

Provider成功後も、結果保存コールバックが `committed: true` と非空の参照IDを返すまでは `succeeded`／`completed` にしない。精算確認が厳密なboolean `true` でなくても、成果物が確定していれば `succeeded` と `completed` にし、`settlement_status` は `reconciliation_pending` のまま結果を返す（D-4-3）。`committed: false` だけを未保存の確定結果とし、null、不正shape、truthyな文字列、参照ID欠損は結果不明として扱う。成果物保存の結果不明・例外は非終端の `running`／`streaming` と `reconciliation_pending` を維持し、例外メッセージを結果へ複製しない。拒否は `failed` かつ `outcome.kind=refused`、空出力の終端は `failed` かつ `outcome.kind=empty` とする。いずれも精算確認の明示証跡がない限り `settled` にしない。利用者クレジットは拒否を含む失敗で返す。受付結果不明は終端にせず `outcome` は null のまま `reconciliation_pending` とする。partial は保存しない。SSEのイベント種別は7種のままである。

`resolveRunReconciliation` は外部照合済みの証跡を受けて、照合待ちRunを `succeeded`、`failed`、または元の `cancelled` のまま `settled` に確定する。resolutionは実行時allowlistで検査し、nullや未知状態を拒否する。既にfailedのRunは精算確定だけ可能で、failed／cancelledからsucceededへの復活を拒否する。既に保存済みの成果物参照と照合結果の参照が異なる場合も拒否する。実際の照会・DB更新・監査イベントは後続永続層の責務である。

永続受付、主要枠予約、Fallback追加予約、成果物保存、精算確認のboolean Gateは実行時に `=== true` で検査する。`maxAttempts` は1または2、最大出力Tokenは正のsafe integerでなければProvider呼出前に拒否する。

これらの真偽値やコールバックは呼出側が確定した事実をドメインへ渡すためのGateであり、DBトランザクション、202応答、Outbox、原価予約の永続性をこの純粋実装だけで保証するものではない。

## 観測とログ

`observeRunEvents` は指定Runのcursorより新しいイベントを順序づけて返すread-only関数である。Provider Adapterを受け取らず、新Run、Attempt、Provider呼出、取消を作らない。通信切断は明示キャンセルと扱わない。

`createRunLogRecord` はallowlist方式でRun／Attemptの識別子、状態、Provider／model ID、結果種別だけを投影する。入力本文、生成本文、Provider request ID、認証Token、例外メッセージを受け取らず、ログへ含めない。

## Run HTTP／SSE transport

`createAiRunRouter` は次のserver-side境界を注入する。

- `AiRunRepository.getRun(runId, { afterSequence, eventLimit })`: 永続層からRun、指定cursorより後のイベント、既知の最新sequence、確定結果を取得する。状態GETと再認可用読取は `eventLimit: 0`、SSE開始時も最大1,001件に制限する。
- `authorizeRunAccess({ request, run })`: server-side Sessionと現在所属を使い、その時点でRunを取得できるかを厳密なbooleanで返す。

repositoryは重複sequenceを一意化した後のlogical event件数へ `eventLimit` を適用し、`afterSequence` より後のevent、`latestSequence`、Run本体を同一snapshotから返す。`eventLimit: 0` ではevent本文を取得しない。確定結果の本文・参照IDはDBから無制限に取得せず、repository側でも取得前またはquery段階でbound／projectionする。transport側の上限は取得後の多層防御であり、DB読取量の上限を代替しない。

クライアントがquery等で申告した園ID・利用者IDは認可根拠にしない。状態GETとSSE開始時にrepository由来のRunで認可し、SSEは各イベント送出直前にもRunを再取得して再認可する。退園・所属変更・Session失効・認可境界の例外はfail-closedで以後のイベントを送らない。認可snapshotをstream寿命中ずっとcacheしない。

routerへmountした相対pathは次のとおり。

- `GET /:runId`: Run状態、精算状態、参照IDと一致する確定結果だけを返す。本文のプロパティは `run_id`、`status`、`organization_id`、`user_id`、`feature_id`、`settlement_status`、`outcome`、`result` である。
- `GET /:runId/events`: `text/event-stream` でRunイベントを再送する。event dataのキーは `runId`、`sequence`、`type`、`status` のままである。

SSEのcursorは `?cursor=` または標準の `Last-Event-ID` を使う。両方がある場合は同値を要求し、欠落時は0として先頭から返す。負数、小数、先頭ゼロ、非数、安全整数外、重複query、query/headerの競合は400、既知最大sequenceより未来は409とする。終端cursorと同値なら空streamを正常終了する。現段階ではevent retentionを行わず、cursor直後から最新sequenceまでの連続eventを要求する。完全に同じ重複イベントは1件へ畳み、sequence欠落または同一sequenceで内容が矛盾するrepositoryデータは500で拒否する。

streamは1回のpullにつき1イベントだけ進め、読み手のbackpressureに従う。client abortやreader cancelは通信資源の解放だけを行い、Run取消・新Run作成・Provider再実行・精算を発火しない。1イベントは4 KiB、1接続の再送は1,000件、確定結果本文はJSON組立前に8,192 UTF-16 code unit、確定結果JSONは64 KiBを上限とする。古すぎるcursorで1,000件を超える再送は409とする。GETとSSEのJSONエラーは `code`（UPPER_SNAKE）、`message`、`request_id` だけを返す。SSE payloadはRun ID、sequence、イベント種別、状態のallowlistだけで、入力本文・生成本文・Token・Provider情報・例外詳細を含めない。確定本文は `succeeded` かつ `settled` で成果物参照が一致する場合だけ、`reference` と `content` の明示projectionとして認可済み状態GETから返す。repository例外は生のmessage・stackをログや応答へ渡さず固定503へ閉じる。

## 単体検証

`tests/ai-run-domain.test.mjs` は決定的なFake Providerで次を検証する。

- 6状態、許可遷移、終端状態の非復活、完了後キャンセル拒否
- ユーザー再生成と内部FallbackのRun分離
- 最大出力TokenとAttempt上限の伝播
- Capability不足時のProvider未呼出
- 機械的失敗だけのAttempt 2、Fallback予約Gate、Attempt 3の禁止
- 安全拒否、恒久エラー、受付結果不明、Provider例外の無条件再送禁止
- truthyな文字列のGateと不正なAttempt上限をProvider呼出前または次Attempt前に拒否
- null、不正shape、未知コード／reasonのProvider結果を自由文漏えいなしでfail-closed
- 空出力を成功にしないこと
- 成果物と精算の両方が確定する前にcompletedを出さないこと
- 照合待ちを非終端で保持し、外部確定時にも終端を復活させないこと
- 未知resolution、cancelledの状態変更、成果物参照の差替えを拒否すること
- Provider未呼出でも主要予約済みなら精算確認を省略しないこと
- 明示的な `committed: false` と不正なcommit結果を区別すること
- cursor観測が実行や取消を作らないこと
- ログ投影に本文、Token、Provider request ID、例外詳細を含めないこと

`tests/ai-run-transport.test.mjs` と `apps/api/tests/ai-run-completion.test.mjs` は実通信・実Providerを使わない決定的なfixture repository／local D1で次を検証する。

- domain実行を一度だけ行ったRunの切断、cursor再接続、確定結果GETでProvider再実行・新Runが0件であること
- 別園、別人、退園後、truthy文字列、認可例外、repositoryのRun取り違えをfail-closedで拒否すること
- stream中の所属失効を次イベント送出前に反映すること
- cursor欠落、`Last-Event-ID`、不正値、競合、未来値、終端値を定義どおり扱うこと
- 完全重複eventの一意化と矛盾重複の拒否
- client abortがRun取消を作らず、未読イベントを先送りしないこと
- SSE本文非搭載、結果payload上限、再送件数上限
- repository例外の固定503化とstderr／responseへの詳細非漏えい
- 確定結果のallowlist projection、`succeeded && settled` Gate、参照ID・本文の事前上限
- 欠落・非object・Arrayの結果shapeを固定エラーへ閉じ、例外詳細を出さないこと
- repositoryのbounded読取引数とsequence連続性

第6〜8波のlocal D1／実Cookie結合検証は対象domain・永続受付・認可snapshot guard・入力本文／結果本文の耐久保存・安全な再claim・終端精算とread projectionの証拠であり、実ProviderのCapability・保持条件・料金、公開環境での認証と配置、SSE復旧率95%の実環境計測、remote D1／Queueでの202後耐久性、Provider受付後のexactly-once、Provider照会job、Dify通信0件を合格とするものではない。これらは後続統合とPhase 0試験に残す。

## 画像出力のPNG検査（HIRANO-482）

`parseNurieOutput` と `parseIllustOutput` は共有の内部PNGパーサーを待つ `Promise` を返す。両Runは検査完了後に画像を完成として扱い、破損は `failed/schema_invalid` にする。既存のbase64文字数上限とPNG本体の5MiB上限を維持し、IHDR・CRC・critical chunk順序・indexed PLTEを検査する。合法なcolor/depth、Adam7の空pass、分割IDAT、ancillary chunkを受理する。

IDATを単一zlibとして `DecompressionStream("deflate")` で展開し、IHDRから求めた正確な行長とfilter 0〜4に照合する。期待展開長は安全な整数かつ40MiB以下とし、不足・余剰・切断・checksum不一致を拒否する。圧縮入力はbackpressureに従って1024byteずつ投入し、展開結果は蓄積せず、異常時は読み書きを中止してlockを解放する。40MiBは期待展開長の制限であり、ランタイムのピークメモリ保証ではない。画素のunfilterや画像の意味・品質評価はこの検査の対象外である。実Provider・依存は追加せず、両機能の `runnable: false` を維持する。アップロード用validatorは別の境界として維持する。

## 共通画像Run・Artifact保存（HIRANO-475）

画像の現在契約は[共通画像Run・保存契約](../verification/hirano475-image-integration-contract.md)を正本とする。画像結果はtext本文と別のtyped Artifactで表し、R2をcreate-onlyで保存した後、ready file・Artifact・Run/Attempt/outbox・画像1クレジットを同じD1 batchで確定する。画像成功と原価照合待ちは両立する。画像の表示・downloadは既存の本人・園・所属・期限検査を通す。

R2保存前に専用staging receiptを耐久保存し、D1公開前の失敗でもkey・hash・期限の追跡を失わない。期限後の明示maintenanceはArtifactを照合して公開確定と排他を取り、同一objectだけを回収する。公開済み画像の保持・削除は既存file lifecycleへ委ねる。本番の自動回収起動は追加していない。

AI受付のHTTP本文上限は128KiBへ分離し、認証JSONの4KiB上限を維持する。画像入力のcanonical保存・読取は64KiB、既存textは16KiB。画像の再生成aliasは入力を持たないリクエスト指紋で冪等receiptを解決するため、親本文の期限後・物理削除後も同じリクエストの202を回復する。新規受付で親本文を取得できなければ410、同じkeyで異なるリクエスト形なら409とする。第7波の本文欠損503は、既存の通常受付・text経路の契約として残る。
