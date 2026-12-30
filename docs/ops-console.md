# 運営画面（/ops）

運営（平野）が、本文を見ずに園（API キーの状態を含む）・ユーザー・利用状況・エラー・監査を確かめる画面（REQ-OPS-01、REQ-OPS-02、HIRANO-635）。書込みは園の新設申請の承認・却下（HIRANO-638）と、園ごとの AI App の停止・再開と一時追加枠の付与・取消（HIRANO-636）だけ。園の owner・admin とは別の権限で、運営者表に入っている本人だけが使える。

## 運営者の判定

- 運営者は D1 の `platform_operators`（`user_id`、`created_at_ms`）で決める。画面からは足せない。
- `GET /api/v1/ops/overview` は、次をすべて満たすときだけ 200 を返す。1つでも欠ければ、未ログインを含めて 404 `NOT_FOUND` で、運営画面があることも見せない。
  - ログインが有効（期限、14日の無操作、30日の絶対期限）で、メール確認済み
  - アカウントの状態が `active`
  - 本人が `platform_operators` にいる
- 運営者と確かめる前に起きた障害も 404 にする（存在を見せない）。確かめた後の障害は 503 `OPS_UNAVAILABLE`。
- 応答を作り終えた後にもう一度判定し、途中で外れたら返さない。

## 運営者を足す・外す

利用者は先にアプリで登録し、メール確認を済ませておく。利用者 ID は `user` 表で確かめる。

```bash
pnpm --filter @minori/api exec wrangler d1 execute minori-v2-dev --config wrangler.dev.jsonc --env development --local \
  --command "INSERT INTO platform_operators (user_id, created_at_ms) VALUES ('<user id>', $(date +%s000));"
```

外すときは同じ表から行を消す（`DELETE FROM platform_operators WHERE user_id = '<user id>';`）。リモートの D1 に対しては `--local` の代わりに `--remote` を使う。リモートへの書込みは本人が行う。

## 画面に出すもの・出さないもの

| 区域 | 出すもの |
|---|---|
| 園 | 新しい順。園名と ID、状態、有効なメンバー数、当月（JST）の推定原価と処理中の分、園の API キーの状態（Claude・Gemini ごとに「未登録」「使えます」「要確認」だけ。キーの値・末尾の文字・登録した人・日時・失敗の理由は返さず、操作も置かない。直近に失敗があっても、使えるキーは「使えます」）、止めている AI App と理由・日時、有効な一時追加枠 |
| ユーザーと所属 | 登録の新しい順。メールアドレスと ID、アカウントの状態、メール確認、所属（園・役割・状態）。名前は出さない |
| エラー分類 | 当月の AI 実行のうち、失敗・拒否・空の出力の件数を AI App と分類コードごとに |
| 画面の予期しないエラー | 当月（JST）の、職員の画面で起きた予期しない例外の件数を、画面・起きた所・種類ごとに件数の多い順（200種類まで） |
| 監査ログ | 園の監査（`audit_logs`）と運営の閲覧（`operator_audit_logs`）を新しい順に100件。`result` が JSON の行（書き出し・保持期間・共有の解除）は `status` だけを出し、解除の理由などほかの欄は出さない。運営の AI App の停止・再開と一時追加枠の行は、運営者が入れた理由を「理由」の欄に出す（2026-12-17 本人決定） |

- 入力・結果・下書き・共有物の本文、ファイル名、Token は返さない。T-LOG-01（`apps/api/tests/no-body-observation.test.mjs`）が運営画面の応答も走査する。
- 件数には転送の上限がある（園・ユーザー各200、所属2000、エラー分類200種類）。超えたら新しい順（エラー分類は件数の多い順）に上限まで返し、画面に「表示しています」と出す。応答が 1MiB を超えるときは 503。
- 形が想定と違う行（空の園名、識別子の形でない ID など）はその行だけ外し、`skipped_rows` の件数を画面に出す。1行の異常で画面全体を止めない。
- 情報を返すたびに、返す直前に `operator_audit_logs` へ `ops.overview.view` を1行残す。記録できなければ情報を返さない（503）。運営者でなくなった・読み込みに失敗した要求は記録しない。
- サポート閲覧（HIRANO-637）はまだない。本番の Prompt・モデル・安全設定は画面から編集しない。

## 画面の予期しないエラー（HIRANO-786）

外部ベータで職員の iPhone の画面が落ちても運営が気付けるよう、画面で起きた予期しない例外を件数だけ記録する。

- 記録するのは3か所。root のエラー境界に来た描画の例外（`render`）、`window` の `error`（`window_error`）、処理されなかった Promise の失敗（`unhandled_rejection`）。listener は root の `Layout` で付けるので、エラー画面を出している間も数える。Chrome の無害な警告「ResizeObserver loop …」（例外を持たない error）は数えない。
- 送るのは `{ source, kind, screen }` の3つだけ（`POST /api/v1/client-errors`、本文256バイトまで、204）。種類（`kind`）は例外の名前（`TypeError`・`AbortError` など決まった14種）か、分類の語（読み込みの失敗 `module_load`、ルートの応答 `route_response`、例外でない値 `non_error`、それ以外 `other`）。画面（`screen`）は URL ではなく React Router のルート ID（`routes/mail` → `mail`）で、URL の中の ID は入らない。ルートが分からないときは `unknown`。語彙は `packages/contracts/src/client-errors.ts` が持ち、API はこの語だけを受ける。文面・スタック・URL・入力・利用者・園は送らず、保存もしない。例外の文面は、読み込みの失敗を見分けるために画面の中で読むだけで送らない。
- 送れるのは、信頼する送信元から、メール確認済みのログイン中の利用者だけ（ほかは 403・401 で数えない）。園に入っていない利用者（新設の申請者など）や運営者も含む。規約への同意の確認より前で受けるので、同意の画面で落ちても数える。件数の表は利用者に結び付かないので同意の前でも受ける（2026-12-27 本人了承）。送信回数の上限（次の項目）のために、同意の前でも利用者ごとの鍵つき HMAC の行を持つ。登録の回数制限（`auth_rate_limit_counters`）と同じ扱いで、件数の表とは結び付かない（2026-12-27 本人了承）。ログイン前の画面（ログイン・新規登録）のエラーは数えない。
- 画面を開くたびに（ルートの移動ごとに）、同じ組み合わせは1回、合わせて5種類までしか送らない。例外が繰り返しても件数が膨らまない代わりに、件数は「起きた回数」ではなく「起きた画面の表示の数」に近い。送信の失敗は画面に出さず、新しい未処理の失敗も作らない。
- サーバー側の上限は、同じ利用者から1時間（毎時0分で区切る。日本時間でも0分）に30回（HIRANO-792）。超えた送信は 429 `CLIENT_ERRORS_RATE_LIMITED` と `Retry-After`（時間帯の終わりまでの秒数、最大3600）で断り、件数に入れない。形の誤った送信（400）は回数に入れない。サーバーの時計が戻って前の時間帯の時刻で届いた送信も、水増しを防ぐ側に倒して断る。画面の側は1回の表示で5回までなので、30回は6画面分の表示で上限いっぱいに送っても届く数で、1人が1日に足せる件数は720までになる。読み方の注意：全画面で起きる不具合は、1人あたり1時間に30件で頭打ちになる。区切りが固定なので、境目をまたぐと短い間に60回まで通る。
- 回数は D1 の `client_error_report_limits`（migration 0038）に、利用者 ID ではなく `AUTH_SECRET` で鍵をかけた HMAC と時間帯の始まりと回数だけで持つ。件数の表とは結び付かないが、`AUTH_SECRET` を持つ側は今の時間帯に誰が何回送ったかを計算できる（送った内容は分からない）。行は利用者ごとに1つで、送り続ける利用者の行は次の時間帯の送信で上書きされ、送らなくなった利用者の行は毎時の定時処理 `retention.client_error_report_limits` で消える。どちらでも前の時間帯の回数は残らないが、D1 の Time Travel の範囲（7日）には残る。drive の準備ではこの表も空にする。件数は目安として読み、急に増えたら同じ時期の API の障害やリリースと照らし合わせる。
- 保存は D1 の `client_error_counts`（日本時間の日×起きた所×種類×画面の件数。migration 0037）。DB の CHECK は、起きた所を3語に、種類と画面を形（種類は英字と `_`、画面は英小文字と `-` の32文字まで）に絞り、URL・数字・空白の入る値を拒む。画面を足しても表を作り直さなくてよいよう、語の列挙は API の境界だけに置く。730日より前に終わった日の行は毎時の定時処理で消す。
- App Store のプライバシー申告は変えていない。扱いは HIRANO-776 のエラーログの判断に合わせる（[掲載情報の下書き](app-store-listing.md) の「本人の判断が要る点」）。

## 園の新設申請（HIRANO-638）

- 区域「園の新設申請」に、審査中を古い順に先に、決定済みを新しい順に100件まで出す。園名・都道府県・申請日、申請者の役職・連絡先メール・利用者 ID。
- 「承認して園を作る」を押すと確認が出て、「承認を確定する」で申請の園名で園を作り、申請者を owner にする。申請者が停止・削除・メール未確認なら承認できない（409）。運営者自身の申請は承認も却下もできない（409 `ORGANIZATION_APPLICATION_OWN`）。同時に承認しても園は1つだけできる。
- 承認・却下には Idempotency-Key を使わない。二度目の操作は、すでに決まった申請として 409 `ORGANIZATION_APPLICATION_DECIDED` になり、画面は一覧を読み直す。
- 「却下する」は理由（1〜500文字）が必須で、理由は申請者の画面に出る。監査ログには理由を入れない。
- 承認は園の監査（`organization.application_approved`）と運営の監査（`ops.organization_application.approve`）に、却下は運営の監査（`ops.organization_application.reject`）に、対象の申請 ID つきで残る。一覧を取得するたびに `ops.organization_application.list` が1行残る（承認・却下の後は一覧を取り直さず、その行だけ差し替える）。概要の表は承認・却下では更新せず、「最新の情報を取得」で取り直す。
- 一般の申請は Worker の変数 `ORGANIZATION_APPLICATIONS` が `open` のときだけ受け付ける。未設定・ほかの値なら受け付けない（ベータは完全招待制）。開けるかは外部公開のときに本人が決める。ローカルの verify-app の `launch` だけは開いている。
- 承認・却下のメール通知はない。申請者は `/garden-application` で結果を見る。

## 園ごとの AI App の停止・再開（HIRANO-636）

- 区域「園」の各行で AI App を選び、理由（1〜500文字）を入れて「この園で止める」を押すと、その園のその App だけが止まる。止めている App を選ぶとボタンが「使えるように戻す」になる。理由なしは 400 `INVALID_OPS_CHANGE_REASON`。
- 止めた App は、その園の新しい受付（再生成を含む）を 403 `AI_FEATURE_SUSPENDED` で拒む。拒んだ受付は利用枠を予約しない。ほかの園・ほかの App は変わらない。受付と停止の判定は D1 の同じ batch で行い、止めた後に受付が入ることはない。
- 止める前に受け付けた Run は止めない。配信・完了・同じ Idempotency-Key の再送はそのまま進む。
- 職員の画面：`GET /api/v1/organizations` の各園に `suspendedFeatureIds` が付く。ホームのカードは「一時停止中」になり入力画面へのリンクを出さず、告知に App 名を出す。URL で作成画面を開いても生成ボタンは押せず、「この園では、このAI Appを一時的に止めています。」と出る（ボタンは「〇〇を生成（一時停止中）」）。作成画面を開いた後に止められたときは、受付の 403 を入力と編集内容を残す拒否として扱い、同じ文を出す（権限の拒否とは区別する）。
- 園の API キーが無いか要確認の App は、同じ応答の `aiKeys.blockedFeatureIds` で返す。運営の一時停止がある App では、一時停止だけを伝える（キーを登録しても使えないため）。`aiKeys.failingProviders` は、使えるキーに最後の失敗（支払い・権限など）が残る事業者で、園長（管理者）だけに返す。暗号化の鍵の障害（Secret が無い・復号できない）はここに出ない。園長には直せないため、ログの `ai_keys.undecryptable` などで運営者が気づく（[cloudflare-development.md](cloudflare-development.md)）。
- 同じ状態への変更は 409 `FEATURE_SUSPENSION_UNCHANGED`、知らない園は 404 `ORGANIZATION_NOT_FOUND`、登録していない App は 404 `FEATURE_NOT_FOUND`。どれも状態と監査を変えない。
- 変更は `operator_audit_logs` に `ops.organization_feature.suspend`／`resume`、対象 `organization_feature`（園 ID）、`feature_id`、理由つきで残る。区域「監査ログ」の対象の欄には App 名も、「理由」の欄には理由を出す。状態の変更・監査・運営者であることの確認は1つの batch で、運営者から外れた後の変更は書き込まない（503）。
- 状態は D1 の `organization_feature_suspensions`（園×App、行があれば停止中。migration 0030、App の id は 0042 で機能カタログの全 id に広げた）。園を消すと行も消える。App は機能カタログに登録した id、理由は前後に空白のない1〜500文字だけを DB の CHECK で受ける（運営監査の行も同じ）。
- 止め・戻しの入口は区域「園」の行なので、表に出ない園（新しい順で200件を超えた分）は画面から操作できない。

## 一時追加枠（HIRANO-636）

- 決定（2026-12-17 本人）：足す先は、その園の各職員の月の利用者クレジット上限。AI App ごとに付ける。内部の原価上限も同じ割合で広げる（足す原価＝回数×原価上限÷利用者クレジット上限、切り捨て）。期限が月をまたぐときは、各月に同じ量を足す。
- 区域「園」の各行で AI App、職員1人あたり月に足す回数（1〜1000）、最後の日（明日から92日以内）、理由（1〜500文字）を入れて「一時追加枠を付ける」を押す。期限は最後の日の終わり（日本時間の翌日0時）。有効な枠は同じ欄に App・回数・最後の日・理由と「取り消す」で出る。「取り消す」は確認を挟み、取り消す理由をその場で入れる（付ける理由の欄とは別）。1つの園で有効な枠は20件まで（超えると 409 `QUOTA_GRANT_LIMIT_REACHED`）。停止中・削除手続き中の園（`organization_states.status` が active 以外）には付けない（409 `ORGANIZATION_INACTIVE`）。
- API：`POST /api/v1/ops/organizations/{organizationId}/features/{featureId}/quota-grants`（本文 `user_credits`・`expires_on`・`reason`、201）、`POST /api/v1/ops/organizations/{organizationId}/quota-grants/{grantId}/revoke`（本文 `reason`）。形の違う入力は 400 `INVALID_QUOTA_GRANT`、見つからない枠は 404、取消済み・期限後は 409 `QUOTA_GRANT_INACTIVE`。運営者以外は 404（確認の後、書き込みの直前に運営者表から外れた場合も 404 で、何も書かない）。
- 受付の枠の判定：`quota_balances.limit_amount` は設定値のまま保ち、予約の batch の中で「予約時刻（受付時刻）に有効な枠の合計」を上限に足して判定する。受付時刻の直後、batch の実行までに取消・期限が来た1件は、受付時刻の枠で判定する。期限・取消の後は足さないので、自動で元の枠に戻る（期限前に使った分は残る）。同時の受付も同じ batch の判定で上限を超えない。
- 利用状況（`GET /organizations/{id}/usage`）の `limit_amount`・`remaining_amount` は、今有効な枠を足した値。期限・取消の後は、追加分で使った量が「今の上限を超えている」と表示される（画面の文言で、期限の切れた一時追加枠で使った分を含むと示す）。照合（reconciliation）は、その月の中で同時に有効だった枠の合計の最大値を上限に足して上限超えを判定する（受付の判定より緩くならない）。
- 状態は D1 の `organization_quota_grants`（migration 0036、App の id は 0042 で機能カタログの全 id に広げた）。取消は行を消さず、取り消した運営者・時刻・理由を残す。回数・期間・理由・取消の組は DB の CHECK で受ける。付与・取消は `operator_audit_logs` に `ops.organization_quota_grant.create`／`revoke`、対象 `organization_feature`（園 ID）、`feature_id`、理由、枠の ID（`quota_grant_id`）・回数・期限つきで残る。園を消して枠の行が消えても、何回・いつまで付けたかは監査に残る。運営画面の監査ログは対象の欄にこれらを出す。

## API 契約

画面のエラーの記録（`POST /client-errors`）、`GET /ops/overview`、`/ops/organization-applications` の3操作、AI App の停止・再開の2操作、一時追加枠の付与・取消の2操作は 04-api-contract.yaml に入れない。運営者だけの内部 API として `tests/api-contract-routes.allowlist.json` の `implementationOnly` に理由つきで置く。運営の書込み API を契約に入れないことは 2026-12-17 に本人が決めた（HIRANO-636）。閲覧の2操作を契約へ入れるかは未決定。
