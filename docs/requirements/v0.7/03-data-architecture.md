# 03 データ設計・状態管理

状態：論理設計。P0の所属・招待・AI入力／結果は実装済みMigrationの名前と制約に合わせた。P0で必要ないテーブルは先行投入しない。関連要件：11のDATA／ORG／COST／API群。

## 共通不変条件

すべての業務リソースにorganization_idを持つ。ユーザーID、所属、ロールはサーバーで確認する。参照元・参照先の園一致を複合外部キーまたは同等のDB制約でも検証する。organization_idは作成後に変えない。Providerの外部IDを主キーにしない。

現在の権限の正本は一つとし、Better Auth Organizationの現在Membershipと、履歴イベントを二つの独立した認可元にしない。現在状態のPlugin互換拡張またはProjectionを採用版で検証する。退園時に現在Membershipを解除しても、参加履歴は失わない。

時間はUTCで保存・日本時間で表示し、月次Quotaの期間境界もAsia/Tokyoで決める。金額は整数のmicros等を使い、通貨・料金版・換算版を一緒に記録する。型の単位を項目名へ明示する。

## 必要な論理エンティティ

| エンティティ | 主な項目・制約 | 導入 |
|---|---|---|
| Auth User／Session／Account／Verification | Better Auth生成Schema。通常Sessionは確認済み本人のみ | P0 |
| Organization／Current Membership | Better Authのorganization・member行＋organization_states・membership_states（active／suspended）・user_account_states。園×本人で有効所属は一つ | P0 |
| membership_events | joined／role_changed／left／rejoined、actor、対象、時刻、操作ID UNIQUE | P0 |
| organization_applications | 申請者（user、削除で連鎖して消える）、申請4項目（園名、都道府県、申請者の役職、連絡先メール）、状態（pending／approved／rejected）、決定者・決定日時、却下の理由、承認で作った園。審査中は1人1件（部分UNIQUE）、本人×Idempotency-Key UNIQUE。承認は申請の状態の確認・園と owner の作成・監査を1つのbatchで行う（REQ-ORG-01、CR-019） | P1 |
| tenant_invitations | 園、宛先、role（admin／member）、7日期限、状態（pending／accepted／expired／revoked）、Token hash／version、招待者。Better Authのinvitation表は使わない | P0 |
| tenant_invitation_deliveries | 招待、送信版、要求ID UNIQUE、queued／sent／failed／unknown、Provider ID | P0 |
| user_preferences | ユーザー設定、最終選択園。認可を代替しない。ホームのAppのお気に入りと並び（home_favorite_app_ids、JSON配列、REQ-UX-02、CR-017）。ユーザー削除で連鎖して消える | P0 |
| organization_settings | データ種別別保持、機能設定、変更日・発効日 | P1 |
| organization_ai_credentials | 園×事業者（anthropic／google）で有効1件（UNIQUE）。暗号文、IV、暗号化の鍵の版、状態（使える／要確認）と状態の版、登録者（nullable。登録者のアカウントを消しても行は残す）、登録日時、最後に確かめた日時、最後の失敗の分類と日時、権限なしのときにモデル一覧で確かめ直した日時。Gemini は有料のキーだと確かめた日時。平文・末尾の文字・ハッシュは持たない。差し替え・削除で行を物理削除する（REQ-AI-05、CR-027、[ADR-054](02-architecture-decisions/ADR-054-organization-ai-keys.md)） | P1 |
| organization_cost_lines | 園ごとに1件。警告の額、停止の額（どちらも円の整数）、版、更新日時。行が無い園は既定（1,000円・3,000円）で扱う。園の削除で連鎖して消える（REQ-COST-01、REQ-COST-03、D-27-9、D-27-13） | P1 |
| ai_key_attempt_limits | 園の API キーの操作の回数。パスワードの失敗は利用者ごとに15分5回、事業者への確認は園ごとに1時間10回まで（※提案値）。利用者 ID・園 ID ではなく AUTH_SECRET で鍵をかけた HMAC・時間帯の始まり・回数だけを持つ。始まりから1時間を過ぎた時間帯の行は毎時の定時処理で消す（D1 の Time Travel の7日には残る） | P1 |
| conversations | 園、本人、feature、題名（最初の発言の先頭30文字）、最後の発言の日時、削除の依頼（番号・依頼日時・取り消した日時・消した日時）。依頼のIdempotency-Keyはidempotency_recordsに置く。保持期限の列は持たず、やりとりのRunの文章の期限から求める。消し終えた行は、番号と削除の日時だけを残す（HIRANO-871） | P1 |
| conversation_turns | 会話、順番、Run、状態（処理中／成功／失敗／取り消し／結果不明）、検索を使うか、検索できなかった理由（回数・停止の線）、AIに送った範囲の始まりのやりとり、作成日時。やりとり1組（発言と返事）が1行。会話ごとに処理中の行は1つまで（部分UNIQUE）。文章は持たない。発言はai_run_inputs、返事と出典はai_run_resultsを正本とし、messagesの表は作らない（HIRANO-871） | P1 |
| ai_runs | 園、本人、feature、parent run任意、6状態、各version、結果参照、outcome（終端時）、settlement_status | P0 |
| ai_run_inputs | Run（1:1）、園、本人、入力本文（canonical JSON）、保持期限。event・監査・ログ・RunReceiptへ複製しない | P0 |
| ai_run_results | Run（1:1）、園、本人、result reference、確定本文（64KiB以下）、保持期限。取得ごとにRun・園・本人・期限を再検査 | P0 |
| ai_run_history_preferences | Run（1:1）、園、本人、本人が付けたタイトル（1〜80文字）、ピン留め日時、アーカイブ日時。タイトルはRunの結果の保持期限と同じ時点で見えなくなり、毎時の定期処理でNULLに戻す（ほかの整理がない行は消す）。Runのupdated_atは変えない（REQ-UX-01、CR-016） | P1 |
| ai_attempts | run、attempt number、Provider・model、Provider request ID、status、usage status | P0 |
| run_events | run、seq、event type、状態、保持期限。Checkpointの表は作らない（HIRANO-871） | P0 |
| dispatch_outbox | run、dispatch key UNIQUE、状態、attempt count、lease | P0・実行方式選定 |
| idempotency_records | 園×本人×operation×key UNIQUE、payload hash、result ID | P0 |
| quota_reservations | run、期間、unit、上限予約量、pending／settled／released／reconcile | P0 |
| usage_ledger | 不変の利用・原価・予約関連イベント。正本は下記。06のUsage の730日では消さない（CR-025） | P0 |
| quota_balances | 台帳／予約から更新する同時実行制御Projection、再構築可能 | P0 |
| files | 園、所有者、R2 key、用途、bytes、MIME、hash、状態、expiry | P0 |
| artifacts | AI生成物の型・内容／file、原Run、園、所有者。テキスト結果の本文はai_run_resultsを正本として参照し、複製しない（D-2-1 仮決定A、2026-10-09）。フォーム型のRunだけが持ち、unlimitedの回答は作らない（D-9-2） | P1 |
| drafts | 元AI Artifact、現在編集版、revision、version check | P1 |
| artifact_versions | draft×version UNIQUE、本文、保存者、保存日時、最大20版 | P1 |
| shared_artifacts | 独立snapshot、園、作成者参照nullable、visibility、共有日起点のretention、解除状態。作成者の退園後も残す（D-8-1） | P1 |
| shared_artifact_files | snapshotとR2保持参照。元の個人履歴削除と独立 | P1 |
| consent_records | purpose、actor、resource scope、文面版、時刻、withdrawal | P0基盤／P1 |
| support_access_grants | 誰に何をいつまで許可するか、承認者、同意ID、reason（許可が終わって90日後にNULLにする。正本は06）、失効 | P1 |
| feedback_submissions | ratingと任意の提供snapshotを分離、同意ID。snapshotは提供から90日で消し、同意の撤回で即時に消す（CR-021） | P1 |
| export_jobs | 所有範囲、承認状態、job status、file、expiry | P1 |
| deletion_jobs／deletion_tombstones | 対象、起因（利用者削除／保持期限満了／保持短縮／退園・退会）、要求日、取消期限、purge期限、媒体別完了、Backup失効予定。復元時は全起因のtombstoneを再適用する。いまはアカウント削除（scope account、起因 user_request）だけを実装し、取消期限＝purge期限（依頼から30日）。deletion_jobs は user に外部キーを持たず、消した後も削除の記録として残る（CR-022、migration 0033）。会話の削除の依頼はここに入れず、conversationsの行に持つ（HIRANO-871） | P1 |
| audit_logs | 操作者、操作種別、対象ID、時刻、結果。本文なし。730日を過ぎた行は毎時の定時処理で消す（CR-025） | P0 |
| artifact_usage_events | 週次KPIの記録。園、成果物ID、種類（generated／copy／save／share）、App、時刻だけで、本文・ファイル名・利用者IDを持たない。園×成果物×種類で保持期間内の最初の1件だけ残す。チャット（unlimited）の返事は成果物ではないので、generated も含めて記録しない（HIRANO-871）。集計はorganization_statesのis_test（運営者が監査つきのCLIで付けるテスト園の印）を除く。保持は06のUsage（本文なし730日）に従い、730日を過ぎた行は監査ログと同じく毎時の定時処理で消す。週次KPIの計測開始（since）は残っている最古の generated の時刻なので、730日より前の週は計測の途中扱いになる（CR-024、CR-025） | P1 |
| client_error_counts | 画面の予期しないエラーの件数（REQ-OPS-02、HIRANO-786）。日本時間の日、起きた所（render／window_error／unhandled_rejection）、種類（例外の名前か分類の決まった語）、画面（URL ではなくルート ID から取った画面名）、件数だけで、文面・スタック・URL・入力・利用者ID・園IDを持たない。API は契約の語彙だけを受け、CHECK は起きた所を3語、種類と画面を英字の形に絞る。送れるのはメール確認済みのログイン中の利用者だけ。保持は06のUsage（本文なし730日）に従い、730日より前に終わった日の行は毎時の定時処理で消す | P1 |
| client_error_report_limits | 画面のエラーの記録の送信回数（HIRANO-792）。同じ利用者から1時間（毎時0分で区切る）に30回を超えた送信を 429 で断り、件数に入れない。利用者 ID ではなく AUTH_SECRET で鍵をかけた HMAC（64桁の16進数）・時間帯の始まり・回数だけを持ち、利用者ID・園ID・送った内容を持たない。件数の表とは結び付かないが鍵を持つ側は利用者ごとに計算できる仮名なので、前の時間帯の回数は次の送信で上書きし、終わった時間帯の行は毎時の定時処理で消す（D1 の Time Travel の7日には残る） | P1 |
| push_devices／notifications | 本人・端末・通知許可、完了Run、配信状態、event UNIQUE | P1画像通知 |
| plans／entitlements／subscriptions | 園プラン、人数、機能別枠。初期は無料枠・決済未接続 | P1 |
| manual_documents | 園、名前（登録のあとは変えない）、見せる範囲（all／administrators。初めの値はadministrators）、状態（active／deleted／purging／purged）、有効な版（nullable。空なら答えに使わない）、作成・公開・範囲の変更・削除の時刻、更新の番号。見せてよいかと、どの版が有効かは、この行だけに持つ。文書と有効な版の組に外部キーを張り、別の文書の版を入れられないようにする（REQ-RAG-01、HIRANO-884） | P1 |
| manual_versions | 園、文書、何版目か、原本のR2 keyと照合値（etag。公開で固定）、原本が確定したか、種類（pdf／docx／txt）、原本の大きさ、登録のときのページ数、文字数、Claudeへ渡すときのバイト数、文字の更新の番号、状態（preparing／ready／purging／purged）、登録者（nullable。登録者のアカウントを消しても行は残す）、作成・公開・差し替え・最後の読み取りか編集の時刻。preparingは文書1つに1つまで。新しい版を作るとき、期限を過ぎたpreparingは同じbatchでpurgingにする | P1 |
| manual_pages | 1行＝1つのかたまり（言葉は[manual](05-ai-feature-specs/manual.md)）。園、版、ページの順番、ページの中の順番、場所（ページ・見出し・段落・行）、文字、スキャンのページか、読み取りのRun、更新の番号。文字の無いページも1行持つ。場所・スキャンの印・読み取りのRun・更新の番号はページごとの値で、同じページの行ではいつも同じにし、ページごと入れ替える。見せる範囲は持たない。検索の索引や写しは別に作らない | P1 |
| manual_run_sources | 園、答えのRun、Claudeに渡した全部の版、引用したか、文書が変わった時刻。前の答えを見せてよいかをここから決める | P1 |
| manual_questions | 園、本人が管理者へ送った質問の文、送信者（nullable）、期限（90日） | P1 |
| legacy_id_maps | 旧ID→新ID。実データ移行が生じたときだけ | 将来必要時 |

P0で必要ないテーブルは、論理設計があるだけでMigrationへ先行投入しない。

## 所属・役割

現在状態はactive／suspendedを扱う。leftは現在所属行の物理削除とmembership_eventsのleftで表す（D-3-5 仮決定A、2026-10-09）。joined／left／rejoined／role_changedイベントを追記し、認可が失効してから履歴アクセス復元を判断する。退会削除後の同メール別アカウントへ旧履歴を付与しない。

最後のowner保護と移譲は同時操作で破れない制約にする。最後のownerのアカウント削除は受け付けない（D-8-2 仮決定A、2026-10-10）。先にownerを移すか、園を削除する。アカウント削除から園の削除へは連鎖させない。役割変更・退園時はSessionのアクティブ園表示だけでなく、API、SSE、ファイル、Export、共有、検索にも失効を反映する。

所属の書込みはアプリの原子的service（ロール変更・退園・招待受諾）だけが行い、Better Auth Organization pluginの書込みルートは閉じる。owner移譲は「別メンバーをownerへ昇格→自分を降格」の2操作で行い、ownerは複数でもよい（D-3-2 仮決定A、2026-10-09）。各操作は操作ID UNIQUEのmembership_eventsで冪等化する。最後のowner保護は、owner数を条件にした更新とCHECK guardを同じD1 batchへ入れて実現する。退園時は現在所属行を物理削除し、membership_eventsのleftと本文なし監査は同じbatchで残す（D-3-5 仮決定A、2026-10-09）。Phase 0の最初のownerは、監査行つきの運営CLIで作る（D-3-10 仮決定A、2026-10-10）。スクリプトは `scripts/bootstrap-owner.mjs`（HIRANO-562、手順は [owner-bootstrap.md](../../owner-bootstrap.md)）。利用者による園作成は許可しない。

園間コピー・移動の機能は設けない。データのorganization_idは作成時に固定し、変更しない。

## 招待の状態

招待の業務状態はpending → accepted／expired／revoked。opened、確認メールを送った等はイベントであり、権限付与状態ではない。メール未確認からのacceptは拒否するが、期限内の招待を継続するための必要な情報を安全に保持する。

再送は招待先・役割・園が変わらないことを確認し、新しいToken版を発行して旧Tokenを失効させる。新しい標準期限は再送から7日。これはQ70の再送を安全に具体化した実装ルール。再送も操作IDで冪等化し、Rate limit・送信間隔制限を実装する。期限切れ招待の再発行は、同じレコードをexpiredからpendingへ戻し、Token版を進め、再発行から7日の期限にする（D-3-8 仮決定A、2026-10-10）。revokedとacceptedはこの方法で再発行しない。取消済み招待を暗黙復活させない。2026-10-10時点の `resendInvitation` は、revokedとacceptedを拒否して409にし、pendingとexpiredを同じ更新でpendingへ戻す。期限切れからの再送は現行コードが受け付ける。この確認のためにコードは変更していない。

送信失敗と招待取消を混同しない。配信結果不明の再送で二重の有効招待を作らない。すでにメンバーなら再参加・Role変更を自動実行せず安全に案内する。別メールで開いた場合は、招待先の情報を必要以上に露出せず正しいアカウントでの再認証を案内する。

招待URL・確認URLのGETだけで参加・確認を不可逆に消費しない方式を採用版で検証する。メールのリンクスキャナによる誤消費も試験対象にする。

## AI原文・編集・共有

Phase 0のテキストAI（メール返信のフォーム実行）は、確定結果をai_run_resultsへ保存し、これを不変のAI原文とする。Runがsucceededの場合は、settlement_statusがsettledまたはreconciliation_pendingでも認可済みGETで本文を返す（D-4-3 仮決定B、2026-10-09）。保持期限の到達後は本文を返さない。入力本文はai_run_inputsへ分離して保存する。Phase 0ではdrafts／artifact_versions／shared_artifactsを作らず、編集下書き・版・共有はP1（REQ-CONTENT-02／03）で導入する。

AI原文は生成結果として不変にする。下書きは楽観的排他制御のrevisionを持ち、複数端末更新で黙って上書きしない。明示保存時に新しい版を作り、直近20版へ整理する。自動下書き保存は現在版更新とし、入力ごとの無制限履歴を作らない。saveDraftのcreate_versionがfalseのときはこの更新であり、20版を消費しない。trueのときだけ版を作る。保存した版は現在の下書きへ戻せる。戻す操作は版を消費しない。

unlimitedの回答はartifactsにしない。共有と編集の対象はフォーム型（[core6](05-ai-feature-specs/core6.md)の表でUIがformの機能）だけである（D-9-2 仮決定A、2026-10-10）。manual（園マニュアルAI）の答えもartifactsにせず、共有と編集の対象にしない（[manual](05-ai-feature-specs/manual.md)、HIRANO-884）。

共有は本文・画像参照・見える範囲をsnapshotへ固定する。共有元は今の下書きで、未保存の内容を含む。保存済みの版だけには限らない。draft_revisionが現在の下書きと食い違えば共有せず409を返す。共有はsnapshotのコピーであり、版を消費しない（D-9-1 仮決定A、2026-10-10）。画像は独立R2 keyにコピーするか参照カウントで寿命を分離し、元の個人会話削除だけで共有画像が壊れない。実装方式はPoC後に決める。

shared_artifactsのsource参照から元会話を返さない。作成者が退園しても共有物は残す。author_display.kindがleftのとき、表示は「退園済み」とする。管理はownerとadminが行う。再入園しても、退園前に作った共有物の管理権は戻さない（D-8-1 仮決定A、2026-10-10）。保持の起点は共有した日である。期限は園の会話保持期間（既定365日）である。解除したら閲覧を止め、30日の取消期間のあと削除する（D-8-4 仮決定A、2026-10-10）。アカウント削除では、依頼の時点で作成者の共有物を返さなくなり、取消期限（30日）の後に共有物の行を消す（Q67、2026-12-16 本人決定、CR-022）。

## AI Runの状態機械

```
queued → running → streaming → succeeded
             └──────────────→ succeeded（フォーム／画像）
queued／running／streaming → failed
queued／running／streaming → cancelled
```

終端を後からrunningへ戻さない。失敗後のユーザー再生成はparent_run_id付き新Run。内部Fallbackは同一Runのattempt_no=2で処理し、最大1回の昇格とする。Providerの受付結果不明の間はRunを終端にせず、settlement_status=reconciliation_pendingを持てる。業務状態がsucceededになったあとも精算がreconciliation_pendingのままであり得る。その場合も結果本文は返す（D-4-3 仮決定B、2026-10-09）。Runのsettlement_statusはnot_started／settled／reconciliation_pendingであり、reservedとreleasedは台帳イベントで表す。

安全上の拒否は「システム故障」ではなく、Runのstatus=failedかつoutcome.kind=refused（code：unsafe_input／policy_refusal／provider_refusal）として識別する。危険内容を高品質モデルで再試行しない（Attempt 2を作らない）。空の回答はoutcome.kind=emptyとし、成功ステータスだけを返さない。partial（途中までの結果）はPhase 0・初回外部ベータでは保存・表示せず、失敗時の途中deltaは確定結果にしない（D-4-2 仮決定A、2026-10-09）。チャット（unlimited）は例外で、[ADR-052](02-architecture-decisions/ADR-052-ai-execution-cost.md)の「チャットの途中の文章」に従う（HIRANO-871）。

### チャットのやりとりの状態

やりとりは、Runとは別に自分の状態を持つ。結果不明のRunは非終端のまま残るので、Runの状態だけを見ると、その会話で次を送れなくなるため。終わり方は次の5つで、どれでも次の発言を送れる。やりとりを閉じるのは、Runを変えるのと同じbatchで行う。

| 終わり方 | やりとりの状態 | 1人月300回に数えるか |
|---|---|---|
| 書き終えた | 成功 | 数える |
| 失敗・安全上の拒否・空の返事 | 失敗 | 数えない |
| 始められなかった（園のキーが使えない、許可の取り消し、メンテナンス、時間内に始まらないなど） | 失敗。ほかの機能のように実行待ちへ戻さない | 数えない |
| 本人が止めた | 取り消し | 返事の最初の文字を受け取った後なら数える。前なら数えない |
| 実行が途中で落ちた、応答が壊れた | 結果不明。再送しない | 照合が終わるまで、1回分を取ったままにする |

## Usage台帳と予約・精算

usage_ledgerは履歴追記式とし、既存行の金額を上書きして整合を合わせない。

| 項目群 | 内容 |
|---|---|
| 帰属 | organization_id、user_id（削除対応）、feature_id、run_id、attempt_id |
| 一意性 | entry_id、source_event_key UNIQUE、Provider request ID、補正対象entry ID |
| 種別 | provider_cost／user_credit／adjustment。予約そのものは予約テーブルと区別 |
| 使用量 | unit_type、quantity、入力／出力／cache token、画像数、音声秒、検索回数 |
| 金額 | native_cost_micros、currency、pricing_version、FX version、JPY換算micros |
| 確定性 | estimated／confirmed／unknown、請求照合日 |
| 時刻 | occurred_at、reserved_period、recorded_at |

ai_runsの費用表示は台帳からのProjection。UsageイベントやDashboardの集計から再び原価加算しない。Provider費用と利用者クレジットは同じ通貨・単位で合算しない。

実行前にToken上限・検索上限・画像数等から保守的上限を予約する。成功時に実使用量で精算し差額解放。失敗・取消時は利用者枠を返してもProviderの実費は計上する。Provider Usage不明は0円とせず、推定予約を残して照合する。高品質Fallbackにも原価枠を追加予約する。

| 事象 | 利用者クレジット | 内部Provider原価 |
|---|---|---|
| システム・Provider・通信障害で成果物なし | 消費しない／返す | 発生分を記録、不明なら要照合 |
| Schema修復／内部Fallback | 追加消費なし | すべてのAttemptを記録 |
| ユーザー再生成 | 新Run分を予約。画像成功は1クレジット | 新しいAttemptの原価 |
| 同一操作の二重タップ | 同一Run、二重消費なし | 外部再送を抑制 |
| 実行前取消 | 返す | 原則0、実績は照合 |
| Provider実行後取消 | ベータは返す。チャット（unlimited）で、返事の最初の文字を受け取った後に止めたものは1回と数える（HIRANO-871） | 発生済み原価は残す |
| 安全上の拒否（refused） | ベータは返す | 発生分を記録 |

月次予算は従来回答どおり、1,000円でowner・運営へ警告、3,000円で画像・検索・高品質モデル等を停止する。1,000円と3,000円は園ごとに適用する（D-7-2、仮決定 2026-10-10）。これは**総原価3,000円の絶対上限ではない**。軽量テキストを継続する仕様のため、別のRate limitと同時実行制限が必要である。Providerアカウント全体の緊急上限は園ごとの線とは別に置く。金額は月15,000円（※提案値。最終額ではない）。運用設定値は実測後に記録し、未設定で無制限にAPIを呼ばない。

園が自分で契約したキーを使う場合（REQ-AI-05、CR-027）の扱いは次のとおり。

- 台帳の表と単位は変えない。画面では金額を見積もりと示し、請求書の金額とは書かない。事業者が 400〜404 と 429 で断った呼び出しと、事業者を呼ばずに終わった Run は0円で記録する。Provider の実装が課金なしと示したものだけに限り、示していない失敗は見積もりで記録する（HIRANO-812）。Google の課金の案内では、失敗した要求にトークンの料金はかからないとされる（検索結果の引用で確認。公式ページは未読）。成功・安全上の拒否・壊れた出力は、上限の見積もりで記録するので、請求より大きく出る。ただし Claude は、応答に使用量があれば実際の使用量で記録する（HIRANO-813）。チャット（unlimited）も同じ。Gemini の実使用量での精算は HIRANO-610 で決める。運営者は園の請求書を読めないので、請求との照合は運営の検証用の園だけで行う。ほかの園の不明分は0円にせず、不明のまま残す（D-27-10）。
- 園ごとの線は、既定を警告1,000円・停止3,000円のままにする。owner は自分の園の額を変えられる（D-27-9）。停止の線をなくすことはできない（D-27-13）。画像1枚の原価の上限見積もりは約47円なので、3,000円は画像だけなら約64枚にあたる。園のキーでの受付は、この線が本番の環境でも動くことを確かめるまで開けない（D-27-13）。線の動きは次のとおり（HIRANO-814）。
  - 比べるのは、園ごと・日本時間の月ごとの、全機能の見積もり額の合計。精算済みの額に、処理中の予約と、結果が分からず照合を待つ予約を、予約したときの上限の見積もりのまま足す。照合で額が決まれば、決まった額に置き換わる。
  - 停止の線で止めるのは、画像（ぬりえ・イラスト）といつも検索する ehon（絵本ソムリエ）の新しい受付と、それらの Attempt 2 への昇格。ehon を止めることは、2026-12-30に本人が決めた（HIRANO-642）。園マニュアルAI のスキャンの読み取り（manual_scan）を作るときは、これも止める対象に入れる（HIRANO-884）。予約した後の合計が線を超えるときに断り、線ちょうどまでは受ける。判定は枠の予約と同じ batch で行うので、同時に受け付けても超えない。断るときは 429 `ORGANIZATION_COST_STOPPED` で、Run・予約・dispatch を作らない。受付済みの Run は最後まで実行する。
  - 検索を使わない文章の機能は止めない。園マニュアルAI の質問も止めない。文章の額も、検索の料金（1回ごと）も合計に入れるので、合計は停止の線を超えることがある。チャット（unlimited）では、検索の分を予約した後の合計が線を超えるとき、検索を止める。検索しない返事は止めない。止めたときの動きは[unlimited](05-ai-feature-specs/unlimited.md)（HIRANO-871）。高品質モデルはまだ無いので、足すときに止める対象へ加える。
  - 額は1円から10,000円の整数で、警告は停止以下（D-27-14。画像だけなら、上限の10,000円は約210枚にあたる）。変えた額はその時点から今月にも効く。見ている版が古いときは断る（409 `COST_LINES_CHANGED`）。変更は前後の額を監査に残す。
  - 警告と停止は、owner と admin のホームと利用状況の画面に出す。member には止まっている App だけを伝え、金額の段階は伝えない。停止の額が画像1枚の予約額より低い園では、月が替わっても作れないので、「来月また作れる」とは書かず、額を上げるよう案内する。運営への警告の表示は未実装。
- サービス全体の緊急上限は、運営者の契約で呼ぶ場合の線なので、園の契約での利用には当てない（D-27-10）。
- 利用者クレジットと、職員・機能・月ごとの上限は変えない。

チャット（unlimited）の回数は、1人月300回、そのうち検索を使う返事は30回まで（2026-12-29 本人決定、HIRANO-871）。月は日本時間で数える。検索の回数は、受付のbatchの中でやりとりの行を数えて止める。受付のときに1回分を取り、検索の料金がかからなかったと分かったとき（検索しなかった、検索がエラーになった）だけ戻す。検索したあとで失敗した・止めた・結果不明になった返事も、検索の1回と数える（園に検索の料金がかかるため。2026-12-30 本人決定）。上限を変えるのは月の変わり目にする。

安全な同時予約はPhase 0（T-COST-02）で実証し、外部ベータ前にremote環境の並行試験で再確認する。月境界、タイムアウト、二重callback、部分保存失敗、キャンセル競合、原価調整を試験する。

## 園マニュアルの文書

園マニュアルAI（REQ-RAG-01）が使ってよいかたまりは、1つの条件で決める。園が同じで、文書がactive、有効な版がready、見せる範囲がallか、質問した人の役割がowner／adminであること。園と役割は画面から受け取らず、所属の表から読む。渡すかたまりを選ぶとき、大きさを足すとき、結果を確定するときに、同じ条件を使う。SQLの案は[設計書](../../implementation/manual-rag.md)に置く。

前の答えを開くときは、版でなく、引用した文書の状態と、渡した全部の文書の見せる範囲を見る（[manual](05-ai-feature-specs/manual.md)の「引用と、前の答え」）。そのため、中身を消したあとも、文書と版の行は番号・状態・見せる範囲・時刻だけを残す。

スキャンの読み取りでは、読んだ文字をmanual_pagesだけに書き、Runの結果にはページの番号だけを残す。Runの結果に文字を入れると、文書を消しても園の保持期間まで残るため。質問の言い換えと答えは1つのAttemptの2回の呼び出しで、両方の額を台帳に入れる。

復旧では、消した・消している途中・見せる範囲を狭めた・公開していなかった状態を、戻したDBに当て直してから公開する。規則の表は設計書の「差し替え・削除・復旧」に置く。

## 非同期ジョブの削除整合

Export／生成／通知／RAG取り込みは、受付時だけでなく確定・配信時にも対象の削除状態と所属を検証する。削除・保持満了が並行したら、成果物の公開やPushを停止する。R2とD1をまたぐ原子性を装わず、状態・Outbox・清掃Jobで補償する。
