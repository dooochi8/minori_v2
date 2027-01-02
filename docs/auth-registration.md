# Webメール＋パスワード登録

HIRANO-386では、Better Auth `1.7.5`のメール＋パスワード登録をCloudflare Workers／D1へ接続する。独自のpassword hashやSession tokenは実装しない。HIRANO-387では同版の標準確認JWTだけでは一度限り消費と再送世代を保証できないため、下記のD1-backed challengeを確認操作の公開capabilityとして追加する。

## 公開境界

- `POST /api/auth/sign-up/email`だけを登録入口として公開する。共有契約で入力を検証し、Better Authへ渡した後の応答は確認待ち状態だけに縮約する。
- `emailAndPassword.requireEmailVerification: true`と`autoSignIn: false`を併用する。登録時のユーザーは`email_verified = false`で、SessionとCookieを発行しない。
- 通常業務APIとOrganization plugin経路は、Better Authが復元したSessionに加えて`user.emailVerified === true`を再検査する。Organization経路は確認済みでもHIRANO-374の招待・承認認可が入るまで公開せず、plugin側の園作成も常に拒否する。
- verify-emailはHIRANO-387、sign-in、get-session、sign-out、全端末失効はHIRANO-388で公開する。公開応答は利用者名とメールアドレスだけへ縮約し、Session tokenを本文へ返さない。未確認sign-inは通常Sessionを発行せず拒否する。
- Google／Apple、OAuth Provider、iOS transportは対象外。

## メール配送

実メールproviderはResend（無料枠、2026-12-09 JST本人決定、HIRANO-624）。Workerの`AUTH_EMAIL_DELIVERY`で切り替える。

- `unavailable`（リポジトリの既定）: `sendVerificationEmail`を渡さない。画面は確認メールを「送信済み」と表示せず、再送入口は`503 EMAIL_DELIVERY_UNAVAILABLE`を返す。
- `resend`: `apps/api/src/resend-email.ts`が`https://api.resend.com/emails`へ1通ずつ送る。API keyはWorker Secret `RESEND_API_KEY`、送信元はvar `AUTH_EMAIL_FROM`。登録応答は`emailDelivery: "email"`になる。keyか送信元が欠けていれば、宛先に関係なく`unavailable`と同じ動きにし（画面は送信済みと表示しない）、値を含まない警告`email_config_invalid`をアプリを作るときに1回だけログに出す。
- `unavailable`・`resend`以外の値は`scripts/cloudflare-dev.mjs`の検査でdeploy前に止める。Worker側でも`unavailable`と同じ動きにし、`email_config_invalid`を出す。
- Resendが2xx以外を返す、通信に失敗する、10秒で応答しないときは送信失敗として扱い、確認リンクを有効にしない。登録は汎用の`202`、再送は汎用の`200 accepted`を返し、未登録・確認済み・送信失敗を応答から区別できないようにする。エラーは固定文言とHTTP statusだけにし、keyや応答本文をログへ出さない。
- 園への招待メールも同じ設定で送る（HIRANO-670）。`AUTH_EMAIL_DELIVERY=resend`で、key・送信元がそろい、`AUTH_TRUSTED_ORIGIN`がhttp(s)のURLのときだけ、Workerが招待の作成・再送にResendの送信をつなぐ。どれかが欠けると作成・再送は今までどおり`503 INVITATION_UNAVAILABLE`で、招待を作らない。`resend`を選んでいるのに欠けている・形が違うときだけ、アプリを作るときに1回`email_config_invalid`を出し、`problem`に`delivery`（key・送信元・配送方法）か`invitation_origin`（`AUTH_TRUSTED_ORIGIN`）を入れる。リンクは`<AUTH_TRUSTED_ORIGIN>/invitation/<招待ID>#token=<Token>`。リンクのoriginはリクエストのHostを信用せず設定値から作り、信頼判定（`APP_ENV=development`のときだけ使う）と違って、どの環境でもこの値を使う。Resendが4xxを返したら配送状態は`failed`、4xx以外の2xxでない応答・通信失敗・10秒の無応答は届いたか分からないので`unknown`にし、どちらも応答は`503`。ログには`invitation_email_not_sent`と結果の種類・HTTP statusだけを出し、Token・key・宛先・応答本文は出さない。
- Resend無料枠は1日100通・月3,000通。独自ドメインを検証しない間は`onboarding@resend.dev`から、Resendに登録したアドレス宛てにしか届かない。

試験だけは外部通信をしないfake delivery adapterを注入し、合成メールアドレスへ生成される確認URLをメモリまたはテスト専用local D1へ捕捉する。テスト用Workerは`wrangler.test.jsonc`の`do-not-deploy` bundleに分離する。token、URL、password、Session cookieはログへ出さない。

### 送信回数制限

未認証で呼べる登録・確認メール再送の入口には、実provider接続前提として次の二つの制限を適用する。

- 同じ正規化済みメールアドレス: 15分あたり5回
- 同じ送信元: 15分あたり20回

送信元はCloudflareが付与する`CF-Connecting-IP`だけを使う。`X-Forwarded-For`などのクライアント入力は採用せず、ローカルや値がない場合は同じ`unknown`キーへ束ねてfail-closedにする。メールアドレスと送信元の値は保存せず、`AUTH_SECRET`を鍵にしたHMAC-SHA-256の64文字hexだけをD1へ保存する。保存対象はdimension、キーhash、window開始時刻、回数だけであり、制限判定のための本文・IP・メールアドレスのログ出力も行わない。

二つのカウンタ更新と判定は、D1の`batch()`で一つの原子的な処理として実行する。どちらか一方でも制限に達した場合は、Better Authや送信adapterを呼ばず、対象の存在・確認状態・制限超過を区別できない汎用の受付応答を返す。D1が利用できない、スキーマが未適用、結果の形式が壊れている場合も送信を行わず、認証サービス利用不可として終了する。

同じbatchの先頭で、`window_start_ms < 現在のwindow開始時刻 - 2 * 15分` の行を、`window_start_ms` indexの昇順から1要求あたり最大128行だけ削除する。現在の窓と直前2窓は境界を含めて保持し、古い窓の遅着要求が新しい窓を巻き戻したり、保持対象のcounterを削除したりしない。1要求で増える新規行はsourceとemailの最大2行なので、通信が続けば期限切れのbacklogをboundedに排出できる。通信がない間は自動削除は動かず、次の認証受付時にだけ実行する。cleanupの失敗もfail-closedとして送信adapterを呼ばない。

運用監視では平文のメールアドレス・IP・hashを取得せず、例えば`SELECT COUNT(*) AS count, MIN(window_start_ms) AS oldest_window_ms FROM auth_rate_limit_counters`のような集計だけで行数と最古窓を確認する。これは削除の遅延や想定外の増加を検知するための確認であり、個別キーの復元や出力を行わない。

正本にはD1カウンタを採用した。Workers Rate Limiting bindingは、[公式仕様](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)上、simple periodが10秒または60秒に限られ、Cloudflare location単位で、カウンタはeventually consistentかつ正確な会計用途には使えない。今回の15分窓、メール＋送信元の二軸、D1と同じ障害時fail-closedを満たすには適さないため、追加bindingやnamespace設定は導入しない。D1の`batch()`は[公式D1仕様](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch)に従い、文の途中で失敗した場合にシーケンス全体をrollbackする。

確認リンクはBetter Auth 1.7.5が生成するJWTをそのまま公開capabilityには使わない。同版のJWTは同じメール・同じ秒の再生成で同一になり得て、標準GETは確認済みの再実行も成功として扱うためである。配送ごとにWeb Cryptoで独立した256-bit challengeを生成し、D1にはSHA-256 hash、対象user ID・現在email・用途、世代、期限だけを保存する。期限は採用版の標準1時間を明示的に踏襲する。

再送は新世代をpendingへ置き、配送成功後に同じpending世代・未確認userだけをactiveへ昇格する。配送失敗はpendingだけを破棄して旧activeを維持し、同時再送で古い配送完了が新世代を上書きしない。確認リンクのGET／HEADはWeb確認画面を表示するだけで消費せず、同一Originの明示POSTだけがactive challengeを消費する。

challenge消費と`user.email_verified`更新は同じD1 transactionで行う。消費UPDATEのtriggerは保存済みuser ID・現在email・用途に一致するuserだけを更新し、1件更新できなければDBエラーでtransaction全体をrollbackする。成功時も消費行と確認済みuserの双方を読み返す。Better Authの確認hookは現設定で未使用であり、Sessionは発行しない。以後のBetter Auth sign-inと業務APIは同じ`email_verified`を検査する。

## Secrets

`AUTH_SECRET`は32文字以上のランダム値をCloudflare Secretとして設定する。値をGit、Issue、ログへ記録しない。

ローカルでは`apps/api/.dev.vars.example`を`apps/api/.dev.vars.development`へ複製し、値は各開発者の環境だけで設定する。本番は次のSecret名をWranglerで登録する。

```sh
wrangler secret put AUTH_SECRET
```

確認メールをResendで送るときだけ`RESEND_API_KEY`も登録する（手順は`docs/cloudflare-development.md`の「確認メール（Resend）の有効化」）。ローカルの`pnpm dev:api`は既定の`unavailable`のままで、実メールを送らない。

通常のローカル起動とWorker dry-runは、どちらも`wrangler.dev.jsonc`の`development`環境を使う。D1／R2は`remote: false`のため、`pnpm dev:api`からremote resourceへ接続しない。ローカルD1へmigrationを適用後、別terminalの`pnpm dev:web`から`/api` proxy経由で登録を試せる。

Node上でHonoとD1を組み合わせる試験に加えて、Wranglerが生成した実Worker bundleをworkerd上のMiniflareで起動し、登録202、未確認user、Session非作成まで検証する。

## Web Session

WebはBetter AuthのHttpOnly／SameSite Cookieを利用し、`localStorage`や`sessionStorage`へtokenを保存しない。`POST /api/auth/sign-in/email`、`POST /api/auth/sign-out`、`POST /api/auth/session/activity`、`POST /api/auth/revoke-all`は同一Originを必須とし、developmentだけ設定済み`http://localhost:5173`を許可する。入力本文は共通の4096-byte上限で読み取る。

Session Cookieの最大期間は初回認証から30日で、Better Authのrolling refreshは`disableSessionRefresh`で停止する。サーバーは既存`session.created_at`から30日絶対期限、`session.updated_at`から14日idle期限を毎回検査し、境界時点で失効させる。`GET /api/auth/get-session`とページ再読込・自動pollは`updated_at`を更新しない。明示的な利用者操作だけが`POST /api/auth/session/activity`を呼び、条件付きUPDATEでidle起点を更新する。削除済みSessionをINSERTやupsertで復活させない。

`GET /api/auth/get-session`は、有効なSessionがない訪問者（Cookieなし、ログアウト後、失効済みCookie）へ200 `{"status":"signed_out"}`を返す。未ログインは正常な状態であり、ブラウザのコンソールと監視へエラーとして残さない（HIRANO-658）。サーバーの期限検査（14日idle・30日絶対）か停止の検出に当たった要求だけは401でCookieを消し、保護APIの401も変えない。

Sessionの確認そのものに失敗したとき（Better Authのhandlerが成功以外を返す。D1の障害など）は、未ログインと区別して503 `SESSION_UNAVAILABLE`を返し、Cookieは消さない。get-session、activity、revoke-all、二要素の各入口、`/api/auth/organization/*`、`/api/v1`の保護APIは同じ503になる。同意API（`/api/v1/consents`配下）だけは自前の503 `CONSENT_UNAVAILABLE`を返す（HIRANO-674）。

ログインと全端末ログアウトでも、Better Authのhandlerが5xxを返したとき（D1の障害など）は認証情報の誤りと区別して503を返し、Cookieは発行も消去もしない。sign-inは503 `SIGN_IN_UNAVAILABLE`（Sessionを作らない）、revoke-allのパスワード再照合は503 `REAUTHENTICATION_UNAVAILABLE`（Sessionを消さない）を返す。sign-inの上流が成功でも応答本文を読めないときは、同じ503 `SIGN_IN_UNAVAILABLE`にする。パスワードの誤りは従来どおりsign-inが401 `SIGN_IN_REJECTED`（未確認は403）、revoke-allが403 `REAUTHENTICATION_FAILED`のままである。Better Authの流量制限（429）は、sign-inでは429 `SIGN_IN_RATE_LIMITED`として誤りと区別する。revoke-allの再照合では403 `REAUTHENTICATION_FAILED`になる（HIRANO-800、下の「Better Authの流量制限」）。

`POST /api/auth/revoke-all`は、Sessionの作成時刻に基づく任意のfreshness時間を認可根拠にせず、現在のcredential passwordをその場で再照合した場合だけ同一userの全Sessionを削除する。単端末ログアウトと全端末失効はCookieも期限切れにする。Cookie cacheは有効化せず、DB削除後の旧Cookie再利用を拒否する。

アカウント停止・削除状態はメール確認と別の正本である。sign-in、get-session、activity、revoke-allと保護APIは`user_account_states`を毎回確認し、状態行の欠損・`suspended`・`deleted`をfail-closedに拒否する。新規userだけはDB triggerが同じINSERT transaction内で`active`を初期化する。ログイン時の自己修復や既存userの暗黙active化は行わず、inactive検出時は同一userのSessionを全削除する。

将来アカウントを`suspended`または`deleted`へ遷移させるwriterを追加する際は、状態遷移と対象userの全Session削除を同じtransactionで原子的に実行することを統合Gateとする。現時点ではその公開writerを実装しない。

### Better Authの流量制限

Better Auth 1.7.5は、自分の`handler`に来た要求の回数を数える流量制限を持つ。上の「送信回数制限」（D1）とは別の仕組みで、Workerのisolateごとのメモリで数える（HIRANO-817）。

- **どの環境でも効く**：`rateLimit.enabled`を`true`にし、実行時の`NODE_ENV`に頼らない（HIRANO-818、2026-12-28 JSTに本人が決定）。既定のままだと`NODE_ENV`が`production`のときだけ効くが、`wrangler.dev.jsonc`と`wrangler.production.jsonc`は`NODE_ENV`を設定していない。
- **Session確認は対象外**：保護APIは要求のたびに内部で`/get-session`を呼ぶ。Session tokenは推測で当てられないので、`customRules`で制限から外す。
- **登録と確認メールの再送も対象外**：どちらも上の「送信回数制限」（D1）が先に数える。二重に数えると、受け付けた表示のまま登録や送信を捨てるので、`customRules`で制限から外す。
- **枠は送信元IPと入口ごと**：Cloudflareが付ける`CF-Connecting-IP`だけを使い、`X-Forwarded-For`などは読まない。IPv6は/64で1つに数える。値がないときは1つの枠を共有する。`CF-Connecting-IP`を利用者が偽れないことはCloudflareの動きに頼っていて、ローカルの試験では示せない。
- **IPは保存しない**：制限のためにBetter Authへ渡した送信元IPがSessionの行に残らないよう、`session.ip_address`は常に空（NULL）にする。

| 入口 | 上限 | 上限に当たったときの応答 |
|---|---|---|
| ログイン | 10秒あけずに続けて3回まで（成功も数える） | 429 `SIGN_IN_RATE_LIMITED` |
| 2段階認証（設定・解除と、ログイン時の確認） | 10秒あけずに続けて3回まで。設定の仕上げとログインの6桁コードは同じ枠で、ほかは入口ごと | 429 `TWO_FACTOR_RATE_LIMITED` |
| 全端末ログアウトの再照合 | 10秒あけずに続けて100回まで | 403 `REAUTHENTICATION_FAILED` |
| ログアウト | 10秒あけずに続けて100回まで | 503 `SIGN_OUT_FAILED` |

回数は、最後に通した要求からその秒数があくと数え直す。止めた要求は数えないので、押し直しても待ち時間は延びない。同じIPのほかの人が先に枠を使うと、もう一度待つことがある。

429の応答は、パスワードやコードを照合せずに返す。`Retry-After`に待つ秒数を入れ、画面には「まだ確認していません。10秒ほど待ってから、もう一度お試しください。」と出す。入力は画面に残る。2段階認証の途中で当たっても、パスワードの確認からやり直さずに続けられる。10回の失敗で15分止める2段階認証のロック（429 `TWO_FACTOR_LOCKED`）とは別である。

この制限で防げないこと：

- 同じIPの利用者どうしは枠を共有する。同じ園の回線で、前の人から10秒あけずに4人が続けてログインすると（全体で30秒近くかかっていても）、4人目は正しいパスワードでも429になり、少し待つことになる。
- 回数はisolateごとに数えるので、要求が複数のisolateに分かれると、合計では3回より多く試せる。
- 多数のIPから1つのアカウントを狙う総当たりは止まらない。パスワードのログインには、アカウントごとの上限がない。

deployした環境で制限が効いているかは、Cookieなしで2段階認証の確認を30回続けて呼ぶと分かる。データは書き込まない。

```sh
URL="https://minori-v2-dev.<account-subdomain>.workers.dev"
for i in $(seq 1 30); do
  curl -s -X POST -H "origin: $URL" -H "content-type: application/json" -d '{"code":"123456"}' \
    -w ' %{http_code}\n' "$URL/api/auth/two-factor/verify-totp"
done | sort | uniq -c
```

- `429 TWO_FACTOR_RATE_LIMITED`が混じる：制限が効いている。
- `401 TWO_FACTOR_CHALLENGE_EXPIRED`が30回：効いていないか、要求が複数のisolateに分かれた。3回くり返して同じなら、効いていないと判断する。

### ローカル受入記録

2026-09-22 JSTに、テスト専用Worker、local D1、合成ユーザー、実ブラウザを使い、確認済み状態からログイン、ページ再読込後のSession復元、単端末ログアウト、再ログイン後の現在パスワード再認証付き全端末失効、失効後の再読込拒否までを1本の連続フローで確認した。確認challengeはローカルプロセス内だけで消費し、ブラウザや端末出力へtoken／確認URLを表示していない。これは実メール配送、remote D1、実Provider、本番、実ユーザーによる確認ではない。

## 根拠

- [Better Auth Email](https://better-auth.com/docs/concepts/email)
- [Better Auth Options](https://better-auth.com/docs/reference/options)
- [Better Auth Basic Usage](https://better-auth.com/docs/basic-usage)
- [Cloudflare Workers Best Practices](https://developers.cloudflare.com/workers/best-practices/workers-best-practices/)
