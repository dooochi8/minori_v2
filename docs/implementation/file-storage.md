# 非公開ファイル保存基盤

## 成果提出の再開（2026-10-01 JST）

本人が独立レビュー・commit/PR化・Linear反映を承認したため、下記9月30日のローカル限定工程の成果を提出する。署名adapterの製品コードは同日の検証版から変更なし。独立レビューではP1/P2の指摘なし、通常keyとpercent encodingを含むkeyのネットワークなしHMAC検証も成功。実R2・credentials登録・merge/deployは今回も対象外。
検証と境界は[提出記録](../verification/hirano377-signed-upload-20261001.md)を参照。ファイル入力UIはこの署名adapterとは別の後続差分として扱う。

## 署名PUT接続の作業範囲（2026-09-30 JST）

HIRANO-377、基点 `3d6342067205d967bdfa67bea71988ad8dad8b8c`、branch `codex/HIRANO-377-signed-upload`。
今回承認は署名PUT adapter・Feature認可のローカル実装／試験のみ。既存の未追跡検証証跡を保持し、実R2、credentials登録、commit/push、PR、Linear等の外部更新、merge/deployは行わない。Issueは開始時にIn Progressを取得済み。

既存のD1冪等port・private file service・Session/所属projectionを再利用する。署名の独自実装はせず、Cloudflare公式例がある `aws4fetch@1.0.20`（MIT、追加の推移依存なし、npm公式registryで2024-08-28公開とintegrityを確認）をAPIだけへ追加する。AWS SDK全体の追加はこのPUT署名だけの用途には不要と判断した。画像入力が仕様化されている`unlimited`だけを明示設定で許可し、既定は無効。保持30日・暗号化・AIへの添付接続・画面は変更しない。

署名URLはBearer権限で、発行後のSession失効だけで即時取消にはならない。PUT期限を15分以下へ固定し、完了／取得時には現在の認可を再検査する。R2実環境のCORS、サイズ制約、署名期限、通常通信95%以上の受入は別Gate。

参照: [Cloudflareの署名URL](https://developers.cloudflare.com/r2/api/s3/presigned-urls/)、[aws4fetch公式例](https://developers.cloudflare.com/r2/examples/aws/aws4fetch/)、[aws4fetch 1.0.20上流](https://github.com/mhart/aws4fetch/tree/v1.0.20)。確認日2026-09-30。

## 対象

HIRANO-377 第4波として、REQ-FILE-01、REQ-SAFE-01、REQ-ORG-02 のうちローカルで検証できる非公開ファイル経路を実装する。対象は `image/png` のみで、PNGは8-bit RGBA・非インターレース・IHDR/IDAT/IENDだけの最小形式に限定する。JPEG、音声、PDF、未知形式や追加chunkは許可しない。

実装範囲は次のとおり。

1. 最新Session・本人・園所属を確認し、サーバー生成のfile IDとR2 keyでD1へ`pending`を作る。この時点をユーザー添付画像の保持起点とし、要件の標準30日を`retention_expires_at_ms`へ固定する。
2. R2 objectを事前の容量、MIME、拡張子、全バイト、PNG chunk CRC、展開後scanline、SHA-256で検証する。
3. 検証したR2 version・etag・size・hashをD1へCASで固定し、`ready`だけを取得可能にする。
4. 取得ごとに最新Session・所属・園・所有者・削除状態を確認し、R2のversion・etag・size・hashが固定値と一致しない場合は拒否する。全R2 bodyの読取・hash照合後にもD1のrevision・状態と認可を再取得し、返却直前の退園・削除・権限失効を拒否する。
5. `deleted`を含む取得不可状態を防御する。利用者削除・取消・物理purgeは、取得serviceとは分離した`file-lifecycle` serviceで実装し、HTTP/UIへはまだ接続しない。

R2 keyのprefixは整理用であり、認可根拠には使わない。クライアントのuser ID、園ID、MIME、URLの自己申告だけで認可・検証を通さない。

D1 triggerは、file ID、R2 key、園、所有者、拡張子、MIME、上限byte、upload期限、作成時刻を作成後不変にする。検証済みversion・etag・size・hashも`ready`以降は不変とする。状態遷移は`pending→ready/rejected`と、信頼済み削除ワークフローが使う`ready→deleted`だけを無条件に許可し、`rejected`からの復活は拒否する。`deleted→ready`は`file-lifecycle`の正規取消batchにある専用guardとreceiptが揃う場合だけ許可する。保持期限は承認済み短縮・変更方針を妨げないよう、このidentity triggerの対象には含めない。

## 状態と失敗時の扱い

状態は`pending`、`ready`、`rejected`、`deleted`の4つである。

- `pending`: upload前または検証前。取得不可。
- `ready`: R2の特定versionを全内容検証し、D1へ固定済み。認可後のみ取得可能。
- `rejected`: 期限、容量、MIME、PNG構造・CRC・展開内容のいずれかが不正。取得不可。
- `deleted`: `file-lifecycle`がD1で非公開化した状態。取得serviceはこの状態を拒否し、取消またはpurgeの専用経路だけが後続処理する。

R2とD1には共通transactionがない。したがって原子性を主張せず、次のfail-closed規則を採用する。

- R2検証後のD1更新が失敗した場合、`pending`のままで取得不可とする。
- `rejected`へのCASに失敗した場合、別処理が`ready`にした可能性があるためR2を削除しない。
- R2読取失敗、D1読取失敗、条件付きGET不成立は成功へ読み替えない。
- 保持期限の到達後は`ready`でも取得・完了再実行を拒否する。閲覧、完了再実行、R2再取得では期限を延長しない。

`upload_expires_at_ms`はPUTと初回完了検証を受け付ける短い期限（最大15分）である。`retention_expires_at_ms`はユーザー添付画像をアクセス可能にする保持期限（初期化時から標準30日）であり、両者を流用しない。物理清掃の自動化は別Gateだが、保持期限到達時点から通常取得はできない。

### 期限切れpendingの保守境界

`apps/api/src/domain/files/maintenance.ts` の `createFileMaintenanceService` は、公開HTTPやcronへ自動登録しない、呼び出し元が明示的に起動するbounded batchである。1回の候補取得は最大100行で、`pending`はupload期限到達後、`rejected`は再清掃対象として扱う。`ready`、`deleted`、未期限切れの`pending`、canonicalなR2 keyでない破損行は対象外にする。

候補は`(created_at_ms ASC, id ASC)`のkeyset cursorでページングする。呼び出し元は`run({ nowEpochMs, limit, cursor })`の`nextCursor`を次回の`cursor`へ渡し、`nextCursor: null`になるまで一巡する。その後はcursorなしで新しい一巡を開始する。cursorは保守状態やreceiptではなく、R2削除成功済みの`rejected`も再清掃対象から永久除外しない。これにより、古いrejected行やcanonical不正行が1ページを占有しても、後続の期限切れpendingを恒久的に飢餓させず、次の一巡でR2遅延書込や失敗を再確認できる。cursorの形式不正はD1へ触れずfail closedにする。

候補のD1行について、状態、園、所有者、PNG契約、期限、revision、検証済み値、canonical keyを読み取り、`file_initialize_idempotency_records` に有効なclaimがないことを同じD1 CASで再確認する。CAS成功後にだけ`pending→rejected`を確定し、その後でR2のcanonical keyを削除する。CAS敗北、D1読み書き失敗、row不整合ではR2へ触れない。

D1とR2には共通transactionがないため、R2削除失敗や適用後の応答喪失では`rejected`を戻さず、次回のbounded batchで同じkeyを再試行する。upload保守処理はclaim/receiptを削除せず、同一冪等keyから新しいfile IDを発行する復旧手段にもならない。lease takeover、初期化、完了、ready retention purge、実R2の運用削除、HTTP/UI接続は別Gateであり、利用者削除のD1/R2ライフサイクルは`file-lifecycle`側の専用serviceが担当する。

返却直前の再検査後から呼び出し元がbytesを受け取るまでをD1/R2 transactionにすることはできない。したがって、同時刻の失効と返却について完全な直列化は主張しない。現在の境界は「R2全体検証後に最新D1認可とrevisionを再確認し、その検査で観測できた失効は返さない」である。

利用者削除は要件上「即時アクセス停止→30日取消→物理purge」であり、通常owner Sessionによる即時R2削除とは別である。そのため`FileStorageService`はdelete/purge callableを公開せず、`createFileLifecycleService`が専用receiptとCASを持つ別経路を担当する。`deleted→ready`は取消receiptが`requested`で、専用guardが同一D1 batchに存在する場合だけトリガーで許可する。purgeはreceiptを`purging`へCASした後にR2を削除し、成功後のD1 batchでfile行を物理削除する。R2失敗またはD1応答喪失では状態を戻さず、`purge_failed`または期限切れ`purging`をbounded sweepで再試行する。既存`retention_expires_at_ms`より後へ取消・purgeを延長せず、HTTP/UI・自動cron・実R2接続は別Gateである。

D1 CHECKと`loadFile`の両方で、`max_bytes`を1〜5 MiBの安全な整数に制限し、検証済み`size_bytes`はその上限以下、SHA-256は小文字hex 64文字、R2 keyは園・所有者・file IDから作るcanonical keyであることを確認する。破損行はR2 body取得前にfail closedとする。

## 署名アップロード契約

`PresignedUploadRequest`は、サーバー生成key、`image/png`、上限byte、期限を固定する。`issueBoundPresignedUpload`は、issuerが返したPUT grantについて全固定値と許可済みHTTPS originを再照合する。任意URL、別key、別MIME、別期限への差し替えは拒否する。

`presigned-upload.ts`のR2/S3署名adapterは`aws4fetch@1.0.20`を使い、ネットワーク送信せず署名だけを作る。`unconnectedPresignedUploadIssuer`は従来どおり常に`presigned_upload_unavailable`を返す。実R2接続・公開配置は未実施である。AWS署名処理を製品側で独自実装しない。

設定はサーバー側の`FILE_UPLOAD_ACCOUNT_ID`、`FILE_UPLOAD_BUCKET_NAME`、`FILE_UPLOAD_ACCESS_KEY_ID`、`FILE_UPLOAD_SECRET_ACCESS_KEY`、`FILE_UPLOAD_FEATURES`。すべて揃い、R2 account/key形式・bucket名が妥当で、`FILE_UPLOAD_FEATURES=unlimited`の場合だけ標準アプリへ接続する。空欄・不正値ではpending/claim作成前に503。`FILE_UPLOAD_FEATURES`が空なら使わない設定とみなし、空でないのに残りが欠けている・形が違うときは、発行の要求ごとに値を含まない警告`file_upload_config_invalid`をログに出す。`FILES` bindingと同一bucketであること、bucket限定の最小権限、鍵管理とローテーションは実環境設定時に別途照合する。任意endpoint・public/custom domain・一時credentialsは今回対応しない。

`unlimited`はCore 6で画像入力が定義されたFeatureであり、他のtext formや画像**出力**機能をupload許可へ読み替えない。Featureの明示設定に加え、既存D1認可snapshotで現在の本人・Session・園・所属・Roleを毎回確認する。全有効所属Roleが対象。認可データ取得失敗は成功にしない。Feature一覧の利用可能表示、AI本文へのfile ID取込、Feature別DB権限管理を追加したものではない。

PUT署名は固定のR2 account origin、bucket、サーバー生成key、`Content-Type: image/png`、`Content-Length: size_bytes`、15分以下の期限を拘束する。SDKは標準でContent-Type/Lengthを署名対象から除くため、`allHeaders: true`を必須にして署名対象も確認する。`size_bytes`は今回実ファイルの**正確なbyte数**を指定する（最大5MiB）。ブラウザでは既知サイズのFile/Blobを送り、Content-LengthはHTTPクライアントが自動生成する。未知長stream・chunked転送は対象外。実ブラウザ→R2でのヘッダー/CORS適合は未検証。

SigV4は秒精度なので、署名期限をD1の期限より延ばさず切り捨てる。応答`expires_at`は既存D1契約を維持し、署名の実期限は最大999ms早い。残りの秒単位有効期限がなくなれば署名しない。key内の既エンコード済みtenant segmentはURLへもう一度エンコードし、R2に記録した文字列そのものを指定する。

署名は本文hashを固定しない`UNSIGNED-PAYLOAD`であり、署名PUTが通っても本文を検証済みにはしない。既存completeによるPNG全内容・容量・hash検証、ready version固定と取得時再照合を維持する。有効中のURL再利用・同じkeyの再PUTはできるため、ready後にobjectを変更すると取得はfail closedになる。初期化を再送しても同じreceipt/file IDを使い、期限を延長しない。

## HTTP adapter の境界

`apps/api/src/transport/files/router.ts` は、親アプリが信頼済みの依存を注入してからmountする薄いHTTP adapterである。現在の経路は次の3つに限定する。

`createApp` はこのrouterを `/api/v1` 配下へmountし、既存のBetter Auth Cookie解決と4KiB bounded readerを共用する。第8波でD1永続冪等性portをrequestごとのDB bindingへ接続した。今回、request bindingから署名器・Feature認可を解決するfactoryを接続した。承認済み実設定はまだなく、通常のローカル起動では新規uploadは503のままである。既存ファイルの確定・取得は、現SessionとD1/R2を通して実行する。実Cookie結合は合成署名器の既存試験に加え、合成credentialsを使う実SDK署名→独立Node HMAC検証→local R2保存→complete/contentまで確認する。これはin-processの疑似PUTで、実R2や実HTTP uploadではない。

初期化では署名前のFeature検査だけでなく、署名後・receipt commit後・replay返却前にも現在のpending／Session／所属／Featureを確認する。commit前の失効なら所有claimのCAS付きcleanup、commit後の失効・読取失敗はreceipt/pendingを保持してURLを返さない。再検査の直後からレスポンス返却までの完全な原子性、発行済みURLの即時取消は主張しない。

- `POST /organizations/{organizationId}/uploads`: `{feature_id, filename, mime_type, size_bytes}`を受け、サーバー生成のpendingを初期化し、署名済みPUT URLを返す。
- `POST /files/{fileId}/complete`: 空bodyと`Idempotency-Key`だけを受け、file metadataから園を導出して完了検証する。
- `GET /files/{fileId}/content`: file metadataから園を導出して再認可し、検証済みbytesを`no-store`で返す。

全経路で`getVerifiedSession`、入力境界、現Session・所属・園状態・所有者・保持期限を確認する。書込経路は`isTrustedOrigin(...) === true`を必須とし、応答は原則`Cache-Control: no-store`と`Pragma: no-cache`を付ける。clientはactor、時刻、R2 key、retentionを指定できず、MIMEと上限byteも`image/png`・5 MiB以内のサーバー契約へ照合される。

初期化は、次の親依存がすべて接続されるまで503でfail-closedになる。

- `uploadOrigin` と、固定済みrequestだけを受ける`presignedUploadIssuer`
- 現Feature権限を再検査する`authorizeFeature`
- 園・本人・operation・冪等キー・payload fingerprintを耐久保存する`initializeIdempotency`

プロセス内Mapを本番の冪等性ストアとして使わない。テスト用in-memory portは正常経路の検証専用であり、プロセス再起動・途中crash・claim commit前後のdurabilityを保証しない。`begin`が返すopaque `claimToken`は園・本人・operation・keyへscopeされ、`commit`と必須`rollback`はそのtokenだけを対象にatomicかつ再実行可能でなければならない。D1 portはcommit前に未適用と確定できる署名失敗などでは、`rollbackAndRemovePending`をtoken・revisionと同一batchへ束ねてpendingとclaimを掃除する。batchのDELETEが0行、または適用前後の例外で結果が不明な場合はclaimだけを解放せず、再照合へ残す。旧in-memory portはこのoptional seamがなくても従来のrollback後cleanupを使える。`rollback`はclaimをabortして同じkeyをretry可能にし、port側はlease/expiryまたは同等のcrash recoveryを持つ。初期化ではpending作成、署名発行、期限のcanonical化、claim commitの順に進む。`commit`のrejectやworker断のように適用有無が不明な失敗では、pendingとclaimを削除・rollbackせず503にして、portの再照合・replay・lease/maintenance Gateへ委ねる。D1作成後のプロセス断ではpendingが残り得るが、残ったpendingを取得可能状態へ昇格させる経路はない。
`begin`の戻り値は、record/kindとnew claimのtoken・commit・rollback、replayのresponse shapeを検証し、null・undefined・不完全値は固定503へ閉じる。

標準のD1 adapterは`file_initialize_idempotency_records`を正本にし、園・本人・operation・keyを複合主キーとしてpayload fingerprintを拘束する。claim leaseは5分で、PUTのupload期限（最大15分）より短くする。`begin`でサーバー生成の`file_id`を先に予約し、lease切れのclaimを同じfile IDのままrevision+claim tokenのCASで引き継ぐ。`FileStorageService.initialize`はこの予約IDの既存`pending`を再利用するため、worker crash後の再送でも新しいpending/file IDを増殖させない。upload期限までの復旧なら同じpendingとreceiptを再利用し、期限後は同じfile IDの`UPLOAD_EXPIRED`へ閉じて新しいfile IDを作らない。active claim中はconflict、fingerprint違いは拒否し、committed行は保存済みresponseをreplayする。

`commit`はclaim token・revision・lease期限を条件に`claimed→committed`を更新し、古いclaimやlease切れclaimの更新を拒否する。D1更新後の応答消失など結果不明の例外ではpending/claimを削除せず、`reconcile`でcommitted responseまたはactive/expired claimを再照合する。commit前の署名・response失敗に対する`rollbackAndRemovePending`も同じD1 batch内でscope・file ID・token・revisionをCASし、古いworkerがtakeover後のpendingを消せないようにする。pending側の削除が成立しない場合はclaimを解放しない。通常の`rollback`も同じ予約file IDにpendingが残る間はclaimだけを解放せず、認証失敗やservice factory失敗でpendingを孤立させない。正式migrationとcreateAppへのrequest binding factoryは接続済みで、local D1/R2と実Cookieで確認する。期限切れclaim/pendingの保守jobと、期限後に利用者の明示操作で新規uploadを始めるUIは未実装であり、同じkeyからの自動的な新規ID発行では代替しない。

冪等replayでも保存済みresponseをそのまま返さず、`FileStorageService.assertPending`でfile IDとrequest園の一致、現Session・所属・所有者、pending状態、upload/retention期限を副作用なしに再検査する。初回issuer検証とreplay検証は同じconfigured HTTPS originのcanonical policyを使い、設定値自体もusername/passwordを許可しない。さらに署名URLはconfigured HTTPS originと一致し、credential/hashを持たず、DB pendingのupload期限をcanonical ISO値で完全一致しなければならない。ready/rejected/deletedへの状態遷移、期限切れ、所属失効、別園指定、別originのURLは再署名URLの201へ読み替えない。

`complete`の`Idempotency-Key`は契約上必須だが、現adapterは新たな冪等テーブルを作らず、既存`FileStorageService`のrevision/CASとready状態による再実行安全性を使う。実装済みの初期化用durable冪等テーブルは、実R2署名・PUT proxy・delete/purge/autosave/UI接続の検証を代替しない。

## 検証境界

ローカルMiniflareでD1とR2を接続し、T-FILE-01/T-TENANT-01/T-SAFE-02に対応する正常・否定・競合・故障試験を行う。ただし、以下は別Gateである。

- 実R2の通常通信アップロード成功率95%以上
- 実署名PUTと期限切れ署名の実環境確認
- 公開環境への配置とClient/iOS接続（ローカルcreateAppのHTTP mountは実装済み）
- orphan定期清掃ジョブと運用監視
- JPEG等の追加形式
- 実環境での負荷、メモリ、長時間故障試験

したがって、本実装だけでT-FILE-01全体またはHIRANO-377を完了扱いにしない。

`apps/api/tests/service-auth-integration.test.mjs` は実際に発行したローカルSession Cookieを使い、未設定uploadの503と保存ゼロ、既存ファイルの確定・取得、別ownerへの非公開、所属停止、保持期限を検査する。合成PNGとlocal D1/R2による結合であり、実署名PUTや実R2の成功率は測定しない。

## 参照

- Cloudflare R2 Workers API: `head`、条件付き`get`、object `version` / `etag`、strong consistency
- Cloudflare R2 Presigned URLs: 署名時のmethod・key・期限・header固定
- 関連要件: REQ-FILE-01、REQ-SAFE-01、REQ-ORG-02
- 関連Test: T-FILE-01、T-TENANT-01、T-SAFE-02
