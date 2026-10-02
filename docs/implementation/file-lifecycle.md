# 非公開ファイルの利用者削除ライフサイクル

## 対象

HIRANO-377のローカル検証用として、`apps/api/src/domain/files/lifecycle.ts` に利用者所有のPNGファイルの削除開始、取消、物理purgeを実装する。HTTP adapter、client/UI、cron登録、実R2接続はこの差分の対象外である。

正本要件は、アクセス停止→30日間の取消→稼働D1/R2からの削除である。自動retentionとは別の利用者操作であり、取消猶予を足して既存の`retention_expires_at_ms`を延長しない。

## D1状態

`private_files`の既存状態は変更しない。

- `ready`: 現在のSession・園所属・所有者が揃う場合だけ通常取得可能。
- `deleted`: 削除開始後の隔離状態。通常取得、完了、AI参照に渡す経路から除外する。
- `pending`と`rejected`: 利用者削除の対象にせず、既存upload保守serviceの責務とする。

`private_file_deletion_receipts`はファイルごとに一つのdurable receiptを保持する。

| 状態 | 意味 |
| --- | --- |
| `requested` | D1のfile行を`deleted`へ移し、取消可能。R2 objectはまだ保持する |
| `purging` | 期限到達後にpurge workerがclaim済み。取消不可 |
| `purge_failed` | R2削除に失敗したため、次回sweepで再試行する |
| `cancelled` | 期限内の本人取消でfile行を`ready`へ戻した終端状態 |
| `purged` | R2削除とD1 file行削除を完了した終端receipt。file行は残さない |

receiptには削除対象のcanonical R2 key、元の保持期限、削除後のfile revisionをsnapshotする。未接続のdomain service内部境界では、取消要求にreceipt IDだけでなく、この`file_revision`を`deletionRevision`として必須にする。これは現段階のHTTP/API契約を変更するものではなく、既存の`requestId`経路と公開cancel契約は別途確定する。物理purge後もreceiptを残すことで、同じfile IDを別の状態として復活させない。

## 認可と取消

削除開始・取消の両方で、現在の本人、確認済みメール、active Session、Sessionの14日idle／30日absolute期限、active園、active membership、owner/admin/memberのRoleをD1から再取得する。対象fileの`organization_id`と`owner_user_id`もリクエストと一致させる。別主体・別園・停止所属・削除本人・期限切れSessionは拒否する。読取後の競合も許可しないよう、Sessionの時刻、user／organization／membership stateのversion、member IDを専用guardで同じD1 batch内に再照合し、mutation直前の失効をCHECK違反としてrollbackする。

`private_files_state_transition_before_update`は従来の状態遷移を維持し、`deleted→ready`だけを無条件には許可しない。取消batchに限り、同じfileとreceiptを指す`private_file_lifecycle_guards`の`operation='cancel'`かつ`assertion=1`、receiptの`status='requested'`がトリガーから見える場合に許可する。ガードはbatch末尾で削除するため、通常の直接SQL更新やreceiptなしの復元は失敗する。

purged receiptが残るfile IDは、初期化serviceのreceipt照合とD1の`BEFORE INSERT` triggerの二重境界で再利用を拒否する。これにより、purge後に同じIDをpending→readyへ作り直す経路を閉じる。

## D1/R2境界と競合

削除開始はD1 batchでreceipt作成（またはcancelled receiptの再開）、guard作成、`ready→deleted` CAS、guard assertion検査をまとめる。成功後もR2 objectを保持するため、取消が可能である。D1とR2を一つのtransactionとして扱わない。receiptの再利用は`file_revision`を世代として更新するため、古い取消要求を新しい削除へ適用できない。

purgeは次の順序で実行する。

1. `requested`／`purge_failed`、またはclaim lease切れの`purging`を最大100件取得する。
2. receiptのrevisionと期限を条件に`purging`へCASする。
3. R2のcanonical keyを削除する。失敗時は`purge_failed`へ進め、次回sweepで同じkeyを再試行する。
4. R2削除成功後、D1 batchで`private_files`を削除し、file行が消えたことをguardで確認してreceiptを`purged`へ更新する。

R2削除後にD1応答が失われても、receiptは`purging`のまま残る。claim lease（5分）後に同じkeyを再試行し、D1 file行が既に無ければpurged receiptだけを確定する。取消は`requested`だけを対象にするため、purge claim後にreadyへ戻る競合は成立しない。

purge時刻は`min(削除開始時刻+30日, retention_expires_at_ms)`で計算する。retention到達が先なら取消期間は短くなり、保持期限を延長しない。

保持期限短縮後に旧receiptの`purge_at_ms`まで物理削除が遅延する経路は、現headに保持期限writerが未接続のため今回のin-scopeには含めない。writer接続時に保持期限更新、purge候補条件、既存receiptの扱いを別Gateとして確定し、現実装から推測補完しない。

## 検証境界

`apps/api/tests/files-lifecycle.test.mjs` はMiniflareの合成D1/R2だけで以下を確認する。

- 削除開始直後に通常取得が拒否され、R2 objectは取消のため残る。
- retentionが30日より先に到達する場合、purge時刻を短縮する。
- guardなしの`deleted→ready`がD1 triggerで拒否され、期限内の本人取消だけが復元する。
- purge成功時にR2 objectと`private_files`行を削除し、receiptを`purged`で残す。
- R2失敗を`purge_failed`として残し、次回bounded sweepで再試行できる。
- Session期限切れ、取消期限到達後の取消を拒否する。
- mutation直前のmembership停止で、削除開始・取消のD1 batchがcommitしない。
- purge後の同一file ID初期化と、旧generationの取消を拒否する。
- receipt replayとD1応答喪失後のreceipt返却直前に認可を再取得する。
- 旧cancelの応答喪失回収が、新世代receiptをreplayしない。
- 取消読取後のretention短縮では`deleted`から`ready`へ復元しない。

未検証の別Gateは、実R2、外部credentials、HTTP/UI接続、AI実行経路・検索index停止、cron運用、backupの自然失効、保持期限writer接続後のpurge仕様、E2Eである。AI入力や検索indexは現リポジトリでこのserviceから参照されていないため、本差分だけで停止完了とは主張しない。
