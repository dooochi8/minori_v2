# Cloudflare開発環境

## 現在の状態

HIRANO-383は、固定のCloudflare仮URLでWeb・APIを検証するための開発環境を定義する。独自ドメイン、本番公開、本番データは対象外。

2026-12-09 JST、本人のWranglerログイン後に開発環境を作成し、固定URL（`https://minori-v2-dev.<account-subdomain>.workers.dev`）へdeployした。deployしたのは、main 287558d に手順5の未コミットのconfig 3行（`account_id`・`database_id`・`AUTH_TRUSTED_ORIGIN`）を加えた作業ツリーである。結果は下の「2026-12-09 実環境deploy結果」に記録する。Workersは無料プランのままで、R2はStandardクラスの開発用バケットだけを作成した。

登録→メール確認→ログインは、固定URL上では未確認（HIRANO-387）。確認メールはResendで送れるようになった（HIRANO-624）が、リポジトリの既定は`AUTH_EMAIL_DELIVERY=unavailable`のままで、deploy時に下の「確認メール（Resend）の有効化」で切り替える。

## 開発環境の契約

| 対象 | 固定値・方針 |
|---|---|
| Wrangler config | `apps/api/wrangler.dev.jsonc` |
| Environment | `development` |
| Worker | `minori-v2-dev` |
| 固定URL | `https://minori-v2-dev.<account-subdomain>.workers.dev`（実際のサブドメインはCloudflareダッシュボードのWorkers設定か`wrangler deploy`の出力で確かめる。URLはWorker名とアカウント名から推測できるので、URLを伏せることを守りの前提にしない） |
| D1 binding / 候補名 | `DB` / `minori-v2-dev` |
| R2 binding / 候補名 | `FILES` / `minori-v2-dev-files` |
| Durable Object | `CHAT_RUN_TRIALS` / `ChatRunTrial`（チャットの実行の試し。開発環境だけ。[HIRANO-872](verification/hirano872-chat-run-trial.md)） |
| 必須Worker Secret | `AUTH_SECRET` |
| 任意Worker Secret | `RESEND_API_KEY`（`AUTH_EMAIL_DELIVERY=resend`のときだけ使う）、`AI_KEY_ENCRYPTION_KEY_V1`（園の API キーの暗号化。下の「園の API キーの暗号化」） |
| 任意のAI受付設定 | `AI_PUBLISHED_FEATURES`・`AI_FEATURE_CONFIG`（下の「AI生成の受付と実行」。どちらかがない・不正なら全機能を受け付けない） |
| 非Secret | `APP_ENV=development`、`AUTH_EMAIL_DELIVERY=unavailable`（deploy時に`resend`へ置換できる）、`AUTH_EMAIL_FROM=minori <onboarding@resend.dev>`、`AUTH_TRUSTED_ORIGIN`（リポジトリは`http://localhost:5173`。deploy時だけ作業ツリーで固定URLへ置換） |

`account_id`とD1 `database_id`は意図的に`REPLACE_WITH_...`のままにしている（実値は「開発環境のdeploy手順」の手順5のとおり作業ツリーだけで置換し、コミットしない）。`scripts/cloudflare-dev.mjs`は、このプレースホルダ、Web build、binding、routingを検査し、未確定状態でdry-runまたはdeployへ進まない。

`AUTH_SECRET`は認証実装の必須設定で、既定config・developmentの`secrets.required`・検査scriptの`requiredSecrets`を一致させる。値を`vars`へ入れてはいけない。公開前に対象Workerへの登録を確認する。検査では名前と型だけを照合し、値の取得・表示はしない。名前が存在するだけでは長さ・乱数品質は証明できないため、新規登録時は下の生成手順を使う。

Cloudflare API TokenはCI・CLIのdeploy資格情報であり、Workerへ渡すSecretではない。メールのSecretは`RESEND_API_KEY`だけで、`unavailable`のままでもdeployできるよう`secrets.required`には入れない。

## Assetsとrouting

`apps/client/build/client`をWorkers Static Assetsとして同じWorkerから配信する。

- 実在するassetはWorkerを通さず配信する。
- assetに一致しないWeb navigationは`index.html`へfallbackする。
- `/api/*`は常にWorkerを先に通し、存在しないAPIをSPAの200応答にしない。
- `/.well-known/apple-app-site-association`もWorkerを先に通す。AASAが未実装ならAPI側で明示的に404を返す。

## 環境分離

Wranglerのnamed environmentでは`vars`、Secrets、D1、R2等が自動継承されない。このため`development`内に現在必要なbindingを明示する。後続でSecretを導入するときも同じenvironment内へ明示する。

ローカル開発はD1/R2とも`remote: false`とし、Cloudflare上の開発データを暗黙に読み書きしない。remote resourceを使う確認は別の明示手順として実施する。本番用resourceはこのconfigへ追加しない。本番のWorker、D1、R2、Secretsは別の設定ファイル`apps/api/wrangler.production.jsonc`に別名で定義し、手順は[リリースとロールバック](release.md)の「本番環境」にある（HIRANO-731）。

## Preview方針

固定URLだけを確認メール、iOS連携、受入試験の基準にする。Versioned Preview URLは公開URLになり、固定callbackには使えず、Preview URLのログにも制約があるため現在は`preview_urls: false`とする。

PR Previewが必要になった場合は、Cloudflare Access、Preview専用D1/R2、Secret投入元、保持・削除、費用上限を先に決める。developmentのD1/R2をPreviewから共有利用しない。

## ローカル確認

依存追加なしで設定構造を確認できる。

```bash
node scripts/cloudflare-dev.mjs check
node --test tests/cloudflare-dev.test.mjs
```

`check`と自動テストは外部接続しない。`preflight`は、実account ID・D1 ID・Web build・ローカルmigrationの検査後、Cloudflareへ読み取り接続する。本人のログイン・対象account確認後だけ実行する。Secret未登録、未適用migration、履歴未取得・不正応答・ローカルにない履歴があれば失敗する。外部接続なしのbundle検査には`bundle-check`を使う。

```bash
node scripts/cloudflare-dev.mjs preflight
```

`bundle-check`は一時configへdeploy不可能なdummy account/D1 IDを設定し、`wrangler deploy --dry-run`でWorkerとAssetsをbundleする。Cloudflareへ接続・uploadせず、一時configは終了時に削除する。dummy IDは実resourceの取得証跡にはならない。

```bash
node scripts/cloudflare-dev.mjs bundle-check
```

## 開発環境のdeploy手順

以下は対象accountをユーザーが確認し、本人ログインと開発用resource変更の許可が揃った後の手順。2026-12-09 JSTの初回deployはこの手順で実施した（結果は下の節）。リポジトリルート・Node 24・固定版Wrangler 4.135.0で実行する。Token値やSecret値をログ、Issue、PRへ貼らない。

1. `pnpm --filter @minori/api exec wrangler whoami`で対象accountと権限を確認する。
2. `pnpm --filter @minori/api exec wrangler d1 list`と`pnpm --filter @minori/api exec wrangler r2 bucket list`で候補名の既存resourceを確認する。
3. Cloudflare Dashboardでaccount subdomainと同名Workerの有無を確認する。
4. resourceが存在しなければ、対象account・作成名・費用条件を確認してからD1/R2を作成する。R2で支払情報登録を求められたら本人判断まで停止する。R2なしで進む場合も現在のconfigはFILES必須なので、そのまま検査を迂回せず別途構成変更を行う。
5. 作業ツリーのconfigで`account_id`と`database_id`を実値へ、developmentの`AUTH_TRUSTED_ORIGIN`を固定URLへ置換し、R2候補名を取得結果と照合する。この3行はコミットしない（リポジトリは`REPLACE_WITH_...`と`http://localhost:5173`のまま。`tests/cloudflare-dev.test.mjs`などの試験がこの値を前提にしており、置換中は2026-12-09時点で4件が失敗する）。deploy後は`git checkout -- :/apps/api/wrangler.dev.jsonc`で戻し、`git diff`が空であることを確かめてからコミットする。
6. 下の「必須Secret登録」を実施する。既存の`AUTH_SECRET`は勝手に上書きしない。Workerが存在しない場合のdraft作成も外部変更として対象を確認する。
7. 下の「remote D1 migration」を実施し、履歴・triggerを再取得して照合する。SQLファイルの一部だけを直接適用しない。
8. `pnpm --filter @minori/client build:web`後に`node scripts/cloudflare-dev.mjs preflight`、続けて`node scripts/cloudflare-dev.mjs dry-run`を実行する。両方ともSecretとremote D1履歴を読み取り確認する。
9. dry-runの対象Worker、D1、R2、Assetsが許可された開発環境であることを再確認して、`node scripts/cloudflare-dev.mjs deploy`を実行する。deploy直前にも同じ検査を行う。
10. 固定URLを下の受入表で確認し、同じWorker・D1・R2を再取得して記録する。IDやSecret値ではなくIssue・commit・日時・試験結果・未実施項目を証跡に残す。

`dry-run`と`deploy`は`apps/api`に導入されたWranglerを`pnpm --filter @minori/api exec`で呼ぶ。

### 必須Secret登録（許可後のみ）

まず`wrangler secret list --config wrangler.dev.jsonc --env development --format json`を`pnpm --filter @minori/api exec`経由で実行し、名前を確認する。Worker未作成のエラーは「Secretなし」と同じ扱いにせず、Dashboardで作成対象を再確認する。既存Secretの更新・ローテーションは別の明示判断が必要。

新規登録が必要な場合だけ、乱数32バイトを生成し、値を画面・ファイル・シェル変数へ出さず直接標準入力へ渡す。`set -x`、`tee`、出力保存や生成部分だけの実行は禁止。コマンドの履歴に残るのは生成式であり、値は含まれない。

```bash
node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))' | pnpm --filter @minori/api exec wrangler secret put AUTH_SECRET --config wrangler.dev.jsonc --env development
```

Wrangler 4.135.0は未作成Workerについてdraft作成を案内する場合がある。意図した`minori-v2-dev`以外なら中止する。2026-12-09は、Worker未作成の状態で`secret put`を実行するとWranglerが`minori-v2-dev`を空のWorkerとして作成した。登録後に同じ`secret list`で`AUTH_SECRET` / `secret_text`を確認する。これは値の品質を読み戻す操作ではない。

### 確認メール（Resend）の有効化（本人のみ）

1. https://resend.com で無料アカウントを作る。無料枠は1日100通・月3,000通。有料プランにはしない。
2. 「API Keys」で権限「Sending access」のkeyを作る。keyはチャット・Issue・PR・ファイルへ貼らない。
3. リポジトリルートで次を実行し、聞かれたらkeyを貼る。`secret list`で`RESEND_API_KEY` / `secret_text`があることを確かめる。

```bash
pnpm --filter @minori/api exec wrangler secret put RESEND_API_KEY --config wrangler.dev.jsonc --env development
```

4. deploy手順5で置換する作業ツリーのconfigで、developmentの`AUTH_EMAIL_DELIVERY`も`resend`へ置換する。この行もコミットしない。
5. deploy後、固定URLで自分のResend登録アドレスを使って登録し、確認メールが届いてリンクから確認できることを見る。

同じ設定で園への招待メールも送られる（HIRANO-670）。招待リンクは`AUTH_TRUSTED_ORIGIN`から作るので、`resend`のままdeploy手順5の固定URLへの置換を忘れると、メールのリンクが`http://localhost:5173`を指してしまうので、`scripts/cloudflare-dev.mjs`のdeploy前検査が、`AUTH_TRUSTED_ORIGIN`が開発の固定URL（`https://minori-v2-dev.<account-subdomain>.workers.dev`、パスなし）でないことを理由に止める。deploy前検査は、config の D1 `database_id` が Cloudflare 上の`minori-v2-dev`のIDと一致することも`wrangler d1 list --json`で確かめる。

独自ドメインを検証しない間は、Resendに登録したアドレス宛てにしか届かない。T-AUTH-01の20回試験（HIRANO-626）で別のアドレスが要るため、ドメインをResendで検証して`AUTH_EMAIL_FROM`をそのドメインのアドレスへ変える（HIRANO-625）。

### AI生成の受付と実行

deployしたWorkerは、次の2つがそろって正しいときだけAI生成を受け付ける。どちらかがない、または1か所でも不正なら、全機能が準備中のまま受付を拒否し、Runもクレジットの予約も作らない。

| 名前 | 中身 |
|---|---|
| `AI_PUBLISHED_FEATURES` | 公開する機能のカンマ区切り。今は`mail`・`seisaku`・`youroku`・`geki`・`kotoba`・`otayori`・`denwa`・`hiyari`・`asobi`・`hattatsu`・`ehon`・`nurie`・`illust`だけ。例：`mail,seisaku,youroku` |
| `AI_FEATURE_CONFIG` | 機能ごとの受付設定のJSON文字列。キーは機能、値は`providerId`・`modelId`・`userCreditUnit`・`reservedUserCredits`・`reservedProviderCostJpyMicros`・`userCreditLimit`・`providerCostJpyMicrosLimit`の7項目ちょうど。公開する機能はすべて設定が要る |

Providerは`providerId`で選ぶ。今あるのは次の3つで、どれも`APP_ENV=development`のときだけ使える。

| `providerId` | 使える機能 | 中身 |
|---|---|---|
| `synthetic` | 公開できる機能すべて | 外部へ通信せず課金もしない。テキストの機能は固定の見本文を返す。`nurie`・`illust`は画像用の Gemini Adapter に合成の Gemini 応答（白い 1024×1024 の PNG）を返して通す |
| `gemini` | `nurie`・`illust` | 実際の Gemini API を、園が登録したキーで呼ぶ。園のキーが未登録・要確認なら受付を403 `ORGANIZATION_AI_KEY_UNAVAILABLE` で断る。`AI_KEY_ENCRYPTION_KEY_V<版>` が使えない間は503で断る。実 API の呼び出しは費用の承認後だけ（HIRANO-610） |
| `claude` | `mail`・`seisaku`・`youroku`・`geki`・`kotoba`・`otayori`・`denwa`・`hiyari`・`asobi`・`hattatsu`・`ehon` | 実際の Claude API を、園が登録したキーで呼ぶ。`modelId` は `claude-opus-5-6`・`claude-sonnet-5-6`・`claude-haiku-5-5` のどれか。キーの扱いと実 API の条件は `gemini` と同じ |

`claude` の契約と原価は `docs/verification/hirano813-claude-text-adapter.md`。テキスト用の Gemini Adapter（`createGeminiTextAdapter`、HIRANO-668。契約は `docs/verification/hirano668-gemini-text-adapter.md`）は、`providerId: gemini` でテキスト機能を受け付ける配線がまだない。

`nurie`・`illust`の設定は、`modelId`を`gemini-3.1-flash-image`、`userCreditUnit`を`image_credit`、`reservedUserCredits`を`1`にする（contracts の`IMAGE_GENERATION_POLICY`）。テキスト機能に`image_credit`は使えない。成功1回で画像クレジットを1つ消費し、再生成は別のRunになる。画像はR2の`FILES`へ保存するため、`FILES`がないWorkerでは画像の機能を設定に入れると全機能が閉じる。

各機能の`reservedProviderCostJpyMicros`は、そのProviderの1回分の原価見積もり以上でないと設定が不正になる。`gemini`の見積もりは、価格表`IMAGE_GENERATION_USD_PRICING`の上限トークン数に仮の為替（1ドル150円、`provisional-150-jpy-per-usd`）を掛けた値（46,694,400 JPY micros、約47円）で、`pricing_version`に`-max-estimate`を付けて記録する。実際の使用量と為替の扱いは HIRANO-610 で本人が決める。`claude` の見積もりは、モデルと機能の出力上限で変わる（Claude Sonnet 5.6 の mail は 31,426,650、geki は 43,253,850 JPY micros）。精算では、応答が返す実際のトークン数で計算し直す。実Geminiの1件は数十秒かかり得るため、受付後の`waitUntil`の件数と時間も HIRANO-610 で見直す。

全園共通の AI のキーは無い（CR-027、HIRANO-812）。以前の手順で開発環境に入れた Worker Secret `GEMINI_API_KEY` は読まれないので、残っていれば次で消す（本人の操作）：

```bash
pnpm --filter @minori/api exec wrangler secret delete GEMINI_API_KEY --config wrangler.dev.jsonc --env development
```

受付（202）のあと、同じWorkerが`waitUntil`で実行（dispatch）する。1回の受付で処理するのは最大10件（1回分）で、毎時のcronは最大50件まで処理する。実行を始める前に止まったRun（`waitUntil`が打ち切られた等）は、次の毎時cronが実行する。Providerを呼んでいる途中で止まったRunは、リースの期限後に結果不明（unknown）になり、再実行しない。`waitUntil`が応答の後に動ける時間には上限があるため、実Providerをつなぐとき（HIRANO-610）は受付後の1回分の件数を見直す。

成功したRunは、受付時に予約したクレジットをそのまま消費する（受付後に`reservedUserCredits`を変えても、受付済みのRunには効かない）。受付後に機能を`AI_FEATURE_CONFIG`から外すか、Providerを許されないものに変えると、受付済みのRunはProviderを呼ばずに失敗になり、予約を返す。`AI_PUBLISHED_FEATURES`から外すだけなら新しい受付が止まるだけで、受付済みのRunは最後まで実行する。設定がない・不正な間は、cronも受付済みのRunを実行せず、Runは予約を持ったまま待つ。待ったまま入力の保持期限が来たRunは、設定がなくても失敗にして予約を返す（[ai-run-domain.md](implementation/ai-run-domain.md#実行できないまま期限が来た-run)）。結果の保存期限は園の会話保持期間に従う。受付直後の実行は件数を`ai_dispatch`、失敗を`ai_dispatch_failed`としてログに出す（本文は出さない）。毎時の実行は下の「死活確認と定期処理のログ」の形で出す。

2つは秘密情報ではないので、Wranglerの`vars`に文字列で書く。`secrets.required`を宣言しているため、Wranglerは`.dev.vars`から宣言外の名前を読まない。`AI_FEATURE_CONFIG`をJSONのオブジェクトのまま書くと文字列にならず、受付は閉じたままになる。deployでは手順5で置換する作業ツリーのconfigのdevelopment `vars`へ足し、コミットしない。設定があるのに不正なとき、Workerは`ai_worker_config_invalid`を警告ログに出す。

ローカルでは、呼び出し元の環境変数から渡して`pnpm drive launch --ai-env`で起動する（deployと同じ`src/index.ts`の入口を使う）：

```bash
C='{"providerId":"synthetic","modelId":"synthetic-text","userCreditUnit":"generation_credit","reservedUserCredits":1,"reservedProviderCostJpyMicros":100,"userCreditLimit":100,"providerCostJpyMicrosLimit":100000}'
AI_PUBLISHED_FEATURES=mail,seisaku,youroku AI_FEATURE_CONFIG="{\"mail\":$C,\"seisaku\":$C,\"youroku\":$C}" pnpm drive launch --ai-env
```

ぬりえ・イラストを合成の Gemini 応答で通すとき：

```bash
I='{"providerId":"synthetic","modelId":"gemini-3.1-flash-image","userCreditUnit":"image_credit","reservedUserCredits":1,"reservedProviderCostJpyMicros":50000000,"userCreditLimit":100,"providerCostJpyMicrosLimit":5000000000}'
AI_PUBLISHED_FEATURES=nurie,illust AI_FEATURE_CONFIG="{\"nurie\":$I,\"illust\":$I}" pnpm drive launch --ai-env
```

文章の機能を、園が登録した Claude のキーで動かすときの、機能ごとの設定値の例（実 API を呼ぶので、費用の承認の後だけ）：

```json
{"providerId":"claude","modelId":"claude-sonnet-5-6","userCreditUnit":"generation_credit","reservedUserCredits":1,"reservedProviderCostJpyMicros":50000000,"userCreditLimit":100,"providerCostJpyMicrosLimit":5000000000}
```

`gemini` と `claude` は、`AI_KEY_ENCRYPTION_KEY_V<版>` のある開発環境で使う。`pnpm drive launch --ai-env` はこの鍵を渡さないので、キーを登録できず、受付は503になる。

`pnpm drive launch --synthetic` も同じ env で起動する。設定は `apps/api/src/transport/ai-runs/worker-runtime.ts` の `syntheticAiWorkerVars()` が Worker の機能表（`WORKER_FEATURES`）の全機能について合成 Provider で作り、入口が差し込むのは確認メールと招待の受信箱（HIRANO-672）と、園の API キーを確かめる AI 事業者の代わり（`scripts/verify-app-ai-keys.mjs`、HIRANO-811）だけ。機能を `WORKER_FEATURES` に足せば（テキストの機能は合成の出力も型で求められる）合成モードにも入る。launch が apps/api を `tsc -b` でビルドしてから dist の設定を読むので、src と dist はずれない（新しく clone した直後は先に `pnpm typegen` が要る）。

公開する機能と、機能ごとのクレジット・原価上限は、公開前に本人が決める。

### 園の API キーの暗号化（HIRANO-810）

園が登録した Claude・Gemini のキーは、Worker Secret `AI_KEY_ENCRYPTION_KEY_V<版>`（32バイトの乱数の base64）で暗号化して D1 の `organization_ai_credentials` に置く。設計の正本は [ADR-054](requirements/v0.7/02-architecture-decisions/ADR-054-organization-ai-keys.md)。Secret が無い間は登録だけを断る（状態の `registration_open` が false、登録は 503 `AI_KEY_REGISTRATION_CLOSED`）。名前の形が違う・32バイトでない・2つの版に同じ値を入れた、のどれか1つでもあると、全部の版を使わずに同じ扱いで止める。

ここのコマンドは開発環境のもの。本番では、どの行も `wrangler.dev.jsonc --env development` を `wrangler.production.jsonc --env production` に替える。

最初の1本を入れる（本人の操作。値を画面・ファイル・シェル変数に出さず、`AUTH_SECRET` や本番の値と共用しない）。先に `pnpm --filter @minori/api exec wrangler secret list --config wrangler.dev.jsonc --env development --format json` で、同じ名前がまだ無いことを確かめる。**すでにある名前へもう一度入れない。** 前の値は読み戻せないので、その版で登録したキーがすべて復号できなくなる：

```bash
node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64"))' | pnpm --filter @minori/api exec wrangler secret put AI_KEY_ENCRYPTION_KEY_V1 --config wrangler.dev.jsonc --env development
```

入れ替えるときは次の順に行う。

1. 同じ `secret list` で次の版の名前がまだ無いことを確かめてから、新しい乱数をその名前で足す。V1 を使っているときは下の1行（上のコマンドの写しで V1 のまま実行しない）。古い版は消さない。足した時から、新しい登録は大きい版で書く。

   ```bash
   node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64"))' | pnpm --filter @minori/api exec wrangler secret put AI_KEY_ENCRYPTION_KEY_V2 --config wrangler.dev.jsonc --env development
   ```

2. 毎時の定期処理 `ai_keys.reencrypt` が、古い版の行を1回に10件まで暗号化し直す（1回の起動の D1 の問い合わせを50回に収める。[06](requirements/v0.7/06-security-privacy.md)）。ログの `{"event":"ai_keys.reencrypt","reencrypted":…,"undecryptable":…,"remaining":…}` で `remaining` が 0 になるのを待つ。
3. `remaining` が 0 になってから、D1 の Time Travel の範囲（無料プランは7日）が過ぎたら、古い版を `pnpm --filter @minori/api exec wrangler secret delete AI_KEY_ENCRYPTION_KEY_V1 --config wrangler.dev.jsonc --env development` で消す。先に消すと、復旧で戻した行を復号できない。

**鍵が漏れたか、その疑いがあるとき**は、上の入れ替えをしない。鍵を替えるだけでは、漏れたキーを守れない（[ADR-054](requirements/v0.7/02-architecture-decisions/ADR-054-organization-ai-keys.md)）。規約の第11条は、漏えいを知ったら園へすみやかに知らせると約束している。次の順は手順だけで、演習はまだしていない。

1. 止める：`secret list` に出る `AI_KEY_ENCRYPTION_KEY_` で始まる名前を、`secret delete` ですべて消し、もう一度 `secret list` で0件になったことを見る。キーの登録と AI の受付は503で止まり、まだ送っていない実行は失敗になる。すでに送った実行は最後まで進む。止める前に始まった登録が後から行を書くことがあるので、2分待ってから次へ進む。
2. 知らせる相手を出す。差し替えか削除をした園も、事業者の側に古いキーが残っていることがあるので、監査の記録（730日）からも拾う：

   ```bash
   pnpm --filter @minori/api exec wrangler d1 execute minori-v2-dev --config wrangler.dev.jsonc --env development --remote --json --command "SELECT o.id, o.name, k.provider, u.email FROM (SELECT organization_id, provider FROM organization_ai_credentials UNION SELECT organization_id, result ->> 'provider' FROM audit_logs WHERE action IN ('ai_key.registered', 'ai_key.replaced', 'ai_key.deleted')) k JOIN organization o ON o.id = k.organization_id LEFT JOIN member m ON m.organization_id = o.id AND m.role = 'owner' LEFT JOIN user u ON u.id = m.user_id ORDER BY o.id, k.provider, u.email"
   ```

3. 出た園の園長すべてに、事業者の画面で minori に登録したキー（前に使っていたものも）を無効にするよう知らせる。`email` が空の園は、有効な園長がいない。結果は個人情報なので、画面で見るだけにし、ファイル・Git・Linear・チャットに残さない。
4. 登録済みの行をすべて消し、0件になったことを読み戻す。SQL で消すと監査に残らないので、消した日時と件数だけを Linear に書く：

   ```bash
   pnpm --filter @minori/api exec wrangler d1 execute minori-v2-dev --config wrangler.dev.jsonc --env development --remote --command "DELETE FROM organization_ai_credentials"
   pnpm --filter @minori/api exec wrangler d1 execute minori-v2-dev --config wrangler.dev.jsonc --env development --remote --json --command "SELECT count(*) AS remaining FROM organization_ai_credentials"
   ```

5. これまでより大きい版の番号で新しい鍵を足す（上の入れ替えの手順1のコマンド）。登録が開くので、園に新しいキーを登録してもらう。

本番では、上の設定の置き換えに加えて `minori-v2-dev` を `minori-v2-prod` に替える。

次のときは、`ai_keys.reencrypt` が失敗として `scheduled_run` の `failed_tasks` に入る。どれも運営側の障害なので、園のキーを「要確認」にはしない。

- 古い版の行、または今の版で最も古い行（毎時1件だけ開いてみる）を復号できない。Secret の上書きはここで分かる。今の版の行を開けない間は、残っている古い版の行を暗号化し直さず、毎時失敗を出し続ける。
- 登録済みの行があるのに Secret が無い。
- Secret の名前・長さ・重複が不正（登録済みの行が無くても失敗にする）。

事業者の確認で「いま確認できない」になったときは、`{"event":"ai_keys.unconfirmed","provider":…,"status":…}` を1行出す（`status` は HTTP の番号。つながらなければ null）。同じ番号が続くときは、事業者のエラーの形が変わった疑いがある。

実行のときは次の3つを出す。どれも園・Run・キーの値は出さない。

- `{"event":"ai_keys.undecryptable","provider":…,"cause":"keyring"|"credential"}`：送信の直前に復号できなかった。Run は失敗になりクレジットを返す。`keyring` は Secret が無いか不正、`credential` はその行だけを開けない。
- `{"event":"ai_keys.unreadable","provider":…}`：送信の直前にキーの行を D1 から読めなかった。事業者は呼ばず、Run は待ちへ戻って次の定期処理でもう一度送る。続くときは D1 の障害か、当てていない migration を疑う。
- `{"event":"ai_keys.use_unrecorded","provider":…,"use":…}`：事業者の結果は受け取ったが、キーの状態を記録できなかった。Run の結果は変わらない。`use` は記録しようとした内容（`succeeded` か、`key_rejected` などの失敗の分類）。

今の版の行を開けなくなったとき（Secret の上書きか、行の破損）は、待っても直らない。次の順で直す。

1. 同じ名前へは入れ直さず、さらに次の版の名前で新しい乱数を足す（V2 で起きたなら V3）。その版の行はまだ無いので止まっていた処理が動き、開ける行だけが新しい版へ移る。
2. `remaining` と `undecryptable` が同じ数のまま変わらなくなるまで待つ。毎回無作為に10件までを選ぶので、`reencrypted` が1回 0 になっただけでは終わりではない。開けない行が10件を超えると2つの数は同じにならないので、`remaining` が数時間変わらないことで見分ける。
3. 残った行の園を、次の SQL（読み取りだけ。`3` は今の版）で調べ、園長にキーを登録し直してもらう。差し替えは古い暗号文を開かないので、そのまま通る。

   ```sql
   SELECT organization_id, provider, key_version FROM organization_ai_credentials WHERE key_version <> 3;
   ```

Secret が漏れた疑いがあるときは、入れ替えだけでは守れないので ADR-054 の「保存と暗号化」に従う。

### remote D1 migration（許可後のみ）

最新checkoutの`packages/db/drizzle/*.sql`をすべて対象にする。2026-12-09のdeploy基点287558dでは0000〜0023の24本、trigger名19件。後続migrationが増えた場合も全件照合する。

```bash
pnpm --filter @minori/api exec wrangler d1 migrations apply minori-v2-dev --config wrangler.dev.jsonc --env development --remote
pnpm --filter @minori/api exec wrangler d1 execute minori-v2-dev --config wrangler.dev.jsonc --env development --remote --json --command 'SELECT name FROM d1_migrations ORDER BY id'
pnpm --filter @minori/api exec wrangler d1 execute minori-v2-dev --config wrangler.dev.jsonc --env development --remote --json --command "SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name"
```

適用前に表示される対象名・account・DBを確認し、違えば中止する。適用結果が失敗/不明ならdeployしない。履歴のファイル名をローカルSQL全件と、trigger名をSQLの`CREATE TRIGGER`全件と照合する。`preflight`は履歴の一致を確認するが、trigger定義の改変までは検出しない。

自動検査では`d1 migrations list`を使わない。固定版Wranglerでは同コマンドが履歴tableを初期化するため、代わりに`d1 execute --remote --json`で履歴をSELECTする。履歴table未作成も失敗として止め、勝手に初期化しない。

### 固定URLの受入範囲

| 確認 | 期待値 / 判定の範囲 |
|---|---|
| Web・ログイン画面 | 表示可能。画面表示はログイン成功ではない |
| `/api/health` | 200 JSON で `status` が `ok`。D1 と R2 への到達だけを見る（下の「死活確認と定期処理のログ」）。メールの受入成功は意味しない |
| 存在しない`/api/*`、AASA | 404、SPAへfallbackしない。AASAは未実装 |
| 未ログインの`/api/auth/get-session` | 200 `{"status":"signed_out"}`、認証済み情報を返さない（HIRANO-658。2026-12-09の記録は変更前の401） |
| 登録→メール確認→ログイン | Resendを有効化したdeployで、自分宛て1通の到達と確認をHIRANO-387に記録する。20回試験はHIRANO-626（T-AUTH-01） |
| 園・AI・R2の機能全体、実機 | resourceの存在や画面表示だけで合格にしない。各Issueの残試験で管理 |

## 死活確認と定期処理のログ（HIRANO-803）

`/api/health` は D1 に `SELECT 1`、R2 に存在しないキー `health/probe` の `head` を送り、3秒以内に応答があったかだけを返す。R2 へ物は書かない。両方届けば 200、どちらかが届かないか3秒以内に応答しなければ 503（`retry-after: 10`）で、本文は `{"service":"api","status":"ok"|"unavailable","version":2,"checks":{"database":"ok"|"unreachable","files":"ok"|"unreachable"}}`。届かなかった先ごとにログへ `{"event":"health_check_failed","dependency":"database"|"files","error":"…"}` を1行出す。確かめ終えた結果は同じ env（binding の組）ごとに10秒使い回すので、続けて呼ばれても D1・R2 への問い合わせとログの行は10秒に1回までになる（確かめている最中の同時の要求はそれぞれ問い合わせる）。届かなかった結果も使い回すので、復旧の反映は最大10秒遅れる。Workers が同じ isolate の要求に同じ env を渡すかは実環境で確かめていない（違えば使い回しが効かず、毎回確かめるだけで結果は変わらない）。メンテナンス中も止めない。

毎時の定期処理は、実行ごとに `{"event":"scheduled_run","outcome":…,"cron":…,"scheduled_time":…,"duration_ms":…,"tasks":[…],"failed_tasks":[…]}` を必ず1行出す。

| `outcome` | 出し方 | 意味 |
|---|---|---|
| `succeeded` | `console.info` | `tasks` の処理がすべて成功した |
| `failed` | `console.error` | `failed_tasks` に失敗した処理の名前（`retention.scheduled`・`account_deletion.purge`・`ai_dispatch` など）が入る。予期しない失敗は `retention.unexpected`・`ai_dispatch.unexpected` |
| `skipped` | `console.info` | メンテナンス中（`"reason":"maintenance"`）。処理を1つも起動しない |

各処理の件数や失敗の理由は、処理の名前を `event` にした行に出る（成功は `console.info`、失敗は `console.error` で `error` に理由）。毎時の `ai_dispatch` の行は候補が0件でも出し（受付直後の実行は従来どおり候補があるときだけ）、失敗は `ai_dispatch_failed` ではなく `ai_dispatch` の `console.error` で、理由は例外の名前だけにして本文は出さない（`ai_dispatch.unexpected` も同じ）。失敗した実行は waitUntil に渡した promise を `ScheduledRunFailedError`（失敗した処理の名前だけを持つ）で reject する。公式文書では、最初に失敗した waitUntil がその回の結果として Cron Events に残る（[scheduled handler](https://developers.cloudflare.com/workers/runtime-apis/handlers/scheduled/)）。実際の表示と、失敗した回が再試行されるかは、[通知の試し](monitoring.md#試す開発環境)で確かめる。どの処理も同じ時刻で再実行してよい作り（保持期限の処理は件数を区切って進み、AI の実行は lease で二重実行を防ぐ）。どの条件で知らせるかは [本番の障害に気付く](monitoring.md) にある。

## 2026-12-09 実環境deploy結果

本人のMacでNode 24.24.0、pnpm 11.19.0、固定版Wrangler 4.135.0を使い、上の手順どおりに実施した。account IDとD1 IDは記録しない。

| 確認 | 結果 |
|---|---|
| 作成前のresource | D1・R2とも0件、同名Workerなし。workers.devサブドメイン登録済み |
| 作成 | D1 `minori-v2-dev`、R2 `minori-v2-dev-files`（Standard）。支払情報・プラン変更の要求なし |
| `AUTH_SECRET` | `secret list`で`AUTH_SECRET` / `secret_text`の1件。Worker未作成だったため`secret put`時にWranglerが空のWorkerを作成した |
| remote migration | 0000〜0023の24本。`d1_migrations`の履歴がローカルSQLと順序まで一致、trigger 19件が`CREATE TRIGGER`と名前で一致 |
| preflight・dry-run・deploy | 成功。bindingsは`DB`・`FILES`・`ASSETS`とvars 3つ。cronは`0 * * * *` |
| `/`、SPAのルート | 200 `text/html` |
| `/api/health` | 200 JSON `{"service":"api","status":"ok","version":1}` |
| `/api/unknown`、AASA | 404、SPAへfallbackしない |
| 未ログインの`/api/auth/get-session` | 401 `AUTHENTICATED_SESSION_REQUIRED` |

`preflight`と`deploy`は、`pnpm exec`が実行前に依存確認のinstallログを標準出力へ出すと、Wranglerの出力をJSONとして読めずに1回目で止まることがあった。止まったのはWranglerのdeployを呼ぶ前の検査段階で、再実行で通った。再実行の前に反映状況が不明なら`wrangler deployments list`で確かめる。修正はHIRANO-622で扱う。

## 2026-09-21 ローカル検証結果

Node 24.11.0とWrangler 4.135.0で以下を確認した。dummy IDを使ったbundle確認と`wrangler dev --local`だけであり、Cloudflare上のresourceや固定URLを検証した結果ではない。

| 確認 | 結果 |
|---|---|
| Web production build | 成功。`apps/client/build/client/index.html`を生成 |
| Worker + Assets bundle | 成功。Assets 9ファイルと`DB`、`FILES`、`ASSETS`、`APP_ENV`を認識 |
| `/` | 200 `text/html` |
| 未知のWeb route `/settings/profile` | 200 `text/html`、SPA fallback |
| `/api/health` | 200 JSON、`service=api`、`status=ok` |
| 未知の`/api/unknown` | 404 `text/plain`、SPAへfallbackしない |
| `/.well-known/apple-app-site-association` | 404 `text/plain`、SPAへfallbackしない |

上表は2026-09-21のローカル記録であり、現在の認証受入ではない。AASAの404は現在も未実装の期待値。固定workers.dev URL、実D1/R2 binding、remote migration、Secret、公開ログは本作業では未検証である（固定URLでの確認は「2026-12-09 実環境deploy結果」を参照）。

## 参考資料

- [workers.dev](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/)
- [Wrangler environments](https://developers.cloudflare.com/workers/wrangler/environments/)
- [Static Assets routing](https://developers.cloudflare.com/workers/static-assets/routing/single-page-application/)
- [Preview URLs](https://developers.cloudflare.com/workers/versions-and-deployments/preview-urls/)
- [Wrangler Secret commands](https://developers.cloudflare.com/workers/wrangler/commands/workers/#secret-list)
- [D1 execute](https://developers.cloudflare.com/d1/wrangler-commands/#d1-execute)
- [D1 migrationsと履歴table](https://developers.cloudflare.com/d1/reference/migrations/)
