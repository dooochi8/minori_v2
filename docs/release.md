# リリースとロールバック

この文書は、何を「リリース」と呼ぶか、どこにタグを打つか、問題が出たときにどう戻すかを定める。完了範囲と Gate（G0〜G4）の正本は [07 配布・移行・完了条件](requirements/v0.7/07-release-migration.md)で、この文書は書き換えずに参照する。段階3（[factory.md](harness/factory.md)）の前提4は、この文書を指す。

状態（2026-12-15 JST）: Gate のタグに加え、Web の deploy と iOS の TestFlight 提出にもタグを打つと決まった（所有者の決定、HIRANO-555）。Web の deploy 手段は、本人の Mac で `node scripts/cloudflare-dev.mjs deploy` を実行する手動の手順とする。タグはまだ1つもない。Cloudflare の開発環境へは 2026-12-09 JST に初回 deploy をした（[Cloudflare開発環境](cloudflare-development.md)）。以下の手順のうち、実際に確かめたものは「確認済み」、確かめていないものは「未確認」と書く。

## リリースの定義

タグは次の3種類を打つ。G0 は文書の準備だけなのでタグを打たない。

| 節目 | 意味 | タグ | 打つ人・時点 |
|---|---|---|---|
| Gate 合格 | 07 の G1〜G4 の完了条件を満たし、判定を記録した | `gate-G1` 〜 `gate-G4`（注釈付きタグ。main の判定時点のコミット） | 所有者が判定を記録した後 |
| Web の deploy | 下の「Web の deploy」の手順で Cloudflare へ deploy した | 開発は `web-YYYYMMDD-N`、本番は `web-prod-YYYYMMDD-N`（注釈付きタグ。deploy した作業ツリーの HEAD＝置換前の main のコミット。日付は JST、同じ日の N 回目は 1 から） | deploy した人が、開発は Cloudflare開発環境の deploy 手順10（固定URLの受入表）、本番は下の「本番の受入」を確かめた後 |
| iOS の提出 | TestFlight へ build を upload した | `ios-<MARKETING_VERSION>-<build番号>`（注釈付きタグ。build した作業ツリーの HEAD＝main のコミット。build 番号は upload した値で、リポジトリの `CURRENT_PROJECT_VERSION` とは違う。[TestFlight の内部配布](testflight-internal.md) の「Build 番号」。例 `ios-1.0-12`） | 提出した人が、App Store Connect で build が処理済みになったのを確かめた後 |

- 打ち方: `git tag -a gate-G1 -m "G1 合格（判定の記録: HIRANO-N）" <main のコミット>`。Web は `git tag -a web-20261212-1 -m "Web deploy（Cloudflare の version-id: <id>、記録: HIRANO-N）" HEAD`（本番は `web-prod-20261217-1`）、iOS は `git tag -a ios-1.0-12 -m "TestFlight 提出（記録: HIRANO-N）" HEAD` のように、戻すときに要る対応（Web は version-id）をタグのメッセージに残す。どのタグも打った後に `git push origin <タグ名>` で push する。注釈付きタグにするのは、打った人と日時（tagger date）と判定の記録先をタグ自体に残すため。軽量タグは使わない。
- タグは main のコミットにだけ打つ。ブランチや PR の途中には打たない。
- タグを付け替えない。誤って打ったときは削除せず、正しいコミットに `-fix` を付けた名前（例 `gate-G1-fix`、それも誤ったら `gate-G1-fix2`）で打ち直し、誤りを Linear に記録する。
- 「リリース」は、`gate-*` のタグがあるコミットを指す。タグのないコミットは、main にあってもリリースではない。`web-*`（開発は `web-[0-9]*`、本番は `web-prod-*`）と `ios-*` は「どのコミットを配った（deploy・提出した）か」の記録で、リリースの判定には使わない。
- 最新の `gate-*` は、注釈付きタグの tagger date が最も新しいものとする。`git for-each-ref --sort=-taggerdate --count=1 --format='%(refname:short)' 'refs/tags/gate-*'` で求める。Gate の番号やタグ名の並びでは決めない（`-fix` の打ち直しを正しく最新にするため）。

### Web の deploy

Web の deploy は、本人の Mac で [Cloudflare開発環境](cloudflare-development.md#開発環境のdeploy手順)の「開発環境のdeploy手順」に従い `node scripts/cloudflare-dev.mjs deploy` を実行する手動の手順とする。GitHub Actions からの deploy は行わない（Cloudflare の API Token を GitHub の Secret に置くことと CI の変更が要るため。所有者の決定、2026-12-15、HIRANO-555）。

- deploy の前に `git fetch origin` を行い、`git rev-parse HEAD` が `git rev-parse origin/main` と一致することを確かめる。deploy の作業ツリーにはコミットしない config の置換（`account_id`・`database_id`・`AUTH_TRUSTED_ORIGIN`、Resend を使うときは `AUTH_EMAIL_DELIVERY`）が入るので、`git status --porcelain` に出る行が ` M apps/api/wrangler.dev.jsonc` の1行だけであることも確かめる（`git diff --stat` は staged の変更と未追跡のファイルを見ないので、build に入るのにタグの HEAD にない変更を見落とす）。`web-*` タグはこの HEAD に打つ。
- タグのメッセージには、deployment の ID ではなく version の ID を書く（`rollback` が受け取るのは version-id）。deploy の出力と `wrangler deployments list` のどの行に version-id が出るかは**未確認**で、次の deploy で確かめてここに書く。

### deploy前のmigrationの確認

`node scripts/cloudflare-dev.mjs` の `preflight`・`dry-run`・`deploy` は、`wrangler deploy` を起動する前に remote D1 の履歴表 `d1_migrations` を `SELECT` だけで読み、`packages/db/drizzle/*.sql` の全件と名前・順序まで照合する。一致しなければ `wrangler deploy` を起動せず、終了コード1で止まる（検査の読取にも Wrangler を使うが、`secret list`・`d1 list`・`d1 execute` の読取だけ）（HIRANO-751）。`--env production` を付けたときも同じで、対象は `minori-v2-prod` になる。止まる場面は `tests/cloudflare-dev.test.mjs` が開発・本番の両方で確かめている。

| 出る文言 | 原因 | 対処 |
|---|---|---|
| `未適用のmigrationがN件あります: <ファイル名>` | main に入った migration を、その環境の D1 にまだ当てていない | 下の手順で当て、`preflight` からやり直す |
| `このcheckoutに無いmigrationが当たっています` | 作業ツリーが古い、または main 以外のブランチから migration を当てた（D1 の方が先に進んでいる） | `git fetch origin` のあと `git rev-parse HEAD` と `git rev-parse origin/main` の一致を確かめ直す。示された migration が origin/main に無ければ deploy せず、イシューに書く。当てた migration は戻さない |
| `migration履歴がローカルと一致しません` | 順序の入れ替え・重複・適用済みファイルの名前変更 | deploy しない。[Database migration](database.md#recovery-rule) の Recovery rule どおり、適用済みのファイルは編集せず、原因を調べてイシューに書く |
| `Cloudflareの読取結果を確認できません` | ログイン切れ・権限不足、または一度も migration を当てていない D1（履歴表が無い） | `wrangler whoami` で対象 account を確かめる。新しい D1 なら全件を当てる（本番は「本番の作成と初回 deploy」の手順6、開発は [Cloudflare開発環境](cloudflare-development.md#remote-d1-migration許可後のみ)） |

未適用と出たときの対処（本人の Mac、リポジトリルート）：

1. 当てる migration の SQL を読み、古いコードが新しい schema で動くことを確かめる（下の「D1」）。
2. `node scripts/cloudflare-dev.mjs target`（本番は `target --env production`）で、config の `database_id` が Cloudflare 上の同じ名前の D1 と一致することを確かめる。
3. 当てる。適用の前に出る account と D1 名を確かめ、違えば中止する。remote D1 への適用は戻せない。

   ```bash
   # 開発
   pnpm --filter @minori/api exec wrangler d1 migrations apply minori-v2-dev --config wrangler.dev.jsonc --env development --remote
   # 本番
   pnpm --filter @minori/api exec wrangler d1 migrations apply minori-v2-prod --config wrangler.production.jsonc --env production --remote
   ```

4. 履歴を読み戻し、ローカルの `packages/db/drizzle/*.sql` と同じ並びになったことを見る。`--remote` を落とすとローカルの D1 を読むので落とさない。

   ```bash
   # 開発
   pnpm --filter @minori/api exec wrangler d1 execute minori-v2-dev --config wrangler.dev.jsonc --env development --remote --json --command 'SELECT name FROM d1_migrations ORDER BY id'
   # 本番
   pnpm --filter @minori/api exec wrangler d1 execute minori-v2-prod --config wrangler.production.jsonc --env production --remote --json --command 'SELECT name FROM d1_migrations ORDER BY id'
   ```

5. `preflight` をもう一度実行し、通ってから `dry-run`・`deploy` へ進む。

例: 本番 D1 の履歴が 0035 までで、checkout に `0036_organization-quota-grants.sql` があるとき、`preflight --env production` や `deploy --env production` は 0036 を名前で示して止まる。

## 本番環境

園の実データを扱う本番は、開発環境と別の Worker・D1・R2・Secret で動かす（HIRANO-731）。設定は `apps/api/wrangler.production.jsonc` の `production` 環境だけにあり、開発の `apps/api/wrangler.dev.jsonc` とは設定ファイルごと分ける。`node scripts/cloudflare-dev.mjs <check|preflight|bundle-check|dry-run|deploy> --env production` が本番を対象にする。`--env` を付けなければ開発が対象になるので、本番は名前を書いたときだけ動く。

状態（2026-12-17 JST）: 設定と手順を用意した。本番の resource の作成・Secret の投入・migration・deploy・rollback の実行結果は、実施後に下の「実施記録」と HIRANO-731 に書く。Workers・D1 は無料プランで始める（本人決定 2026-12-16）。

### 本番と開発の対応

| 対象 | 本番 | 開発 |
|---|---|---|
| Wrangler config / 環境 | `apps/api/wrangler.production.jsonc` / `production` | `apps/api/wrangler.dev.jsonc` / `development` |
| Worker・固定URL | `minori-v2`・`https://minori-v2.<account-subdomain>.workers.dev` | `minori-v2-dev`・`https://minori-v2-dev.<account-subdomain>.workers.dev` |
| D1（binding `DB`） | `minori-v2-prod` | `minori-v2-dev` |
| R2（binding `FILES`） | `minori-v2-prod-files`（Standard） | `minori-v2-dev-files` |
| R2 バックアップ（binding なし） | `minori-v2-prod-files-backup`（Standard、8日の期限。[復旧手順](recovery.md)） | `minori-v2-dev-files-backup` |
| `APP_ENV` | `production` | `development` |
| メール | `AUTH_EMAIL_DELIVERY=resend` に固定 | `unavailable`（deploy 時に `resend` へ置換できる） |
| 必須 Worker Secret | `AUTH_SECRET`・`RESEND_API_KEY` | `AUTH_SECRET` |
| cron | 毎時（`0 * * * *`） | 毎時 |

`scripts/cloudflare-dev.mjs` の検査は、本番の設定ファイルに別の環境が入っていること、Worker・D1・R2 の名前が上の表と違うこと、`APP_ENV` が `production` でないこと、メールが `resend` でないこと、Worker の入口が `src/index.ts` でないことを拒否する。deploy 前の検査（`preflight`・`dry-run`・`deploy`）は、config の `database_id` が Cloudflare 上の `minori-v2-prod` の ID でないこと（開発の ID を貼り間違えたとき）、`AUTH_TRUSTED_ORIGIN` が本番の固定URL（`https://minori-v2.<account-subdomain>.workers.dev`、パスなし）でないことと、2つの必須 Secret の片方でも無いことも拒否する。確認メールと招待メールのリンクが開発を指すのを防ぐため。独自ドメイン（HIRANO-625）に移るときは、この workers.dev に固定した検査も変える。

独自ドメインは当面使わない（HIRANO-625）。送信元は `minori <onboarding@resend.dev>` のままで、Resend は独自ドメインを検証するまで Resend に登録したアドレスにしか届けない。そのため HIRANO-625 までは、本番で登録（確認メール）も招待も、Resend に登録した本人のアドレスでしかできない。園の職員が使い始めるのは HIRANO-625 の後。

### 本番で動かないもの

| 対象 | 本番で動かない理由 | 確かめ方 |
|---|---|---|
| 確認メールを D1 に書く試験用の入口（`src/test-entry.ts`） | 試験用の `wrangler.test.jsonc` だけが使う。本番の検査は入口が `src/index.ts` でなければ止める | `tests/cloudflare-dev.test.mjs` |
| 合成 Provider（`synthetic`） | `APP_ENV=development` のときだけ登録される（`apps/api/src/domain/ai/worker-providers.ts`）。今は Gemini と Claude も同じで、本番の AI 受付はすべて閉じる。本番で開けるのは HIRANO-610 | `apps/api/tests/ai-worker-runtime.test.mjs` |
| 開発ビルド限定の画面（`/ai/shared-form`） | `build:web` の本番ビルドから外れる | `node scripts/check-production-routes.mjs` |
| 開発の Web オリジン（`http://localhost:5173`）からの認証 | `AUTH_TRUSTED_ORIGIN` を信頼するのは `APP_ENV=development` のときだけ | `apps/api/tests/registration.test.mjs` |

### Secret の置き場と入れ方

本番の Secret は、本番 Worker（`minori-v2`）の Worker Secret だけに置く。リポジトリ、`.dev.vars`、`vars`、Issue、PR、チャット、ログには書かない。投入は本人の Mac で本人の Cloudflare アカウントから行う。

| 名前 | 必須 | 入れ方 |
|---|---|---|
| `AUTH_SECRET` | 必須 | 開発と別の値を新しく作る。下の1行で、値を画面・ファイル・シェル変数に出さずに直接渡す |
| `RESEND_API_KEY` | 必須 | Resend で本番用に別の key（権限 Sending access）を作り、`secret put` の入力に貼る。開発の key を使い回さない |
| `AI_KEY_ENCRYPTION_KEY_V1` | まだ入れない。受付と実行の切り替え（HIRANO-812）と園ごとの月の停止額（HIRANO-814）が本番で動いてから入れる | 入れた時点で園の API キーの登録が開く。全園共通の AI のキーは使わない（CR-027）。開発と別の32バイトの乱数を base64 にして、下の「園の API キーの登録を開く」の1行で直接渡す。無い間は登録を受け付けない（ほかの機能は動く）。控えを残さない。失うと登録済みのキーは復元できず、全園が登録し直す。入れ替えと、鍵が漏れたときの手順は [Cloudflare開発環境](cloudflare-development.md) の「園の API キーの暗号化」 |

```bash
node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))' | pnpm --filter @minori/api exec wrangler secret put AUTH_SECRET --config wrangler.production.jsonc --env production
pnpm --filter @minori/api exec wrangler secret put RESEND_API_KEY --config wrangler.production.jsonc --env production
pnpm --filter @minori/api exec wrangler secret list --config wrangler.production.jsonc --env production --format json
```

園の API キーの登録を開くのは、HIRANO-812 と HIRANO-814 が本番で動いてからにする。先に上の `secret list` で `AI_KEY_ENCRYPTION_KEY_` で始まる名前が無いことを確かめ、次を1回だけ実行する。すでにある名前へもう一度入れると、登録済みのキーがすべて復号できなくなる。

```bash
node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64"))' | pnpm --filter @minori/api exec wrangler secret put AI_KEY_ENCRYPTION_KEY_V1 --config wrangler.production.jsonc --env production
```

`secret list` では名前と型（`secret_text`）だけを見る。生の wrangler コマンドでは `--env production` を落とさない。落とすと開発と同じ名前の空の Worker（`minori-v2-do-not-deploy`）に入る。値は読み戻せない。既にある本番の Secret を入れ替えるときは、全員のログインが切れる（`AUTH_SECRET`）などの影響を先に確かめる。

### iOS の本番 Build がつなぐ API

iOS の本番 Build（TestFlight・App Store に上げる Release 構成）は、本番の固定URL `https://minori-v2.<account-subdomain>.workers.dev` の API につなぐ。内部配布だけの build は開発の固定URLを `server.url` で読む（[TestFlight の内部配布](testflight-internal.md)、TestFlight Internal Only）が、職員へ配る本番 Build には開発の固定URLやローカルの開発サーバーを入れない（Release 構成は `capacitor.config.json` に `server` が残っていると build を止める。[iOS実機・Simulator検証](ios-device-validation.md)）。`capacitor://localhost` から別オリジンの API へつなぐ方式と Cookie の条件は HIRANO-393 で決める。独自ドメイン（HIRANO-625）に移るときは、この URL と確認メールのリンクを一緒に変える。

### 本番の作成と初回 deploy（本人の Mac）

リポジトリルート・Node 24・固定版 Wrangler 4.135.0 で、上から順に行う。`pnpm --filter @minori/api exec` が終わらないときは、`apps/api` で `WRANGLER_SEND_METRICS=false ./node_modules/.bin/wrangler …` と直接呼ぶ。account ID・D1 ID・Secret の値は記録に残さない。

1. `git fetch origin` のあと、`git rev-parse HEAD` が `git rev-parse origin/main` と一致し、`git status --porcelain` が空であることを確かめる。
2. `pnpm --filter @minori/api exec wrangler whoami` で対象 account を確かめる。`wrangler d1 list` と `wrangler r2 bucket list` で、本番の名前（`minori-v2-prod`・`minori-v2-prod-files`・`minori-v2-prod-files-backup`）がまだ無いことと、開発の resource があることを見る。
3. 作る。R2 は Standard クラス。支払情報やプラン変更を求められたら止めて本人が判断する。

   ```bash
   pnpm --filter @minori/api exec wrangler d1 create minori-v2-prod --location apac --update-config=false
   pnpm --filter @minori/api exec wrangler r2 bucket create minori-v2-prod-files --location apac --update-config=false
   pnpm --filter @minori/api exec wrangler r2 bucket create minori-v2-prod-files-backup --location apac --update-config=false
   pnpm --filter @minori/api exec wrangler r2 bucket lifecycle add minori-v2-prod-files-backup expire-8d --expire-days 8 -y
   ```

   `--update-config=false` を付けないと、Wrangler が `apps/api/wrangler.jsonc`（試験用）へ binding を書き足すかを既定 yes で聞く。聞かれたら No にする。作ったあと `git status --porcelain` が空であることを確かめる。

4. 作業ツリーの `apps/api/wrangler.production.jsonc` だけを置換する：`account_id`、`database_id`（手順3の出力）、`AUTH_TRUSTED_ORIGIN`（`https://minori-v2.<account-subdomain>.workers.dev`）。この3行はコミットしない。
5. 上の「Secret の置き場と入れ方」で `AUTH_SECRET` と `RESEND_API_KEY` を入れる。Worker が無いと Wrangler が空の `minori-v2` を作る（開発の 2026-12-09 と同じ）。名前が `minori-v2` 以外なら中止する。
6. 当てる前に `node scripts/cloudflare-dev.mjs target --env production` で、config の `database_id` が Cloudflare 上の `minori-v2-prod` の ID と一致することを確かめる（Wrangler は名前ではなく config の ID の D1 に当てるため、開発の ID を貼っていると開発に当たる）。そのあと空の本番 D1 へ全 migration を当て、履歴とトリガーを読み戻して、ローカルの `packages/db/drizzle/*.sql` の全件と `CREATE TRIGGER` の全件に照合する。

   ```bash
   pnpm --filter @minori/api exec wrangler d1 migrations apply minori-v2-prod --config wrangler.production.jsonc --env production --remote
   pnpm --filter @minori/api exec wrangler d1 execute minori-v2-prod --config wrangler.production.jsonc --env production --remote --json --command 'SELECT name FROM d1_migrations ORDER BY id'
   pnpm --filter @minori/api exec wrangler d1 execute minori-v2-prod --config wrangler.production.jsonc --env production --remote --json --command "SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name"
   ```

   適用の前に出る対象（account・`minori-v2-prod`）を確かめ、違えば中止する。`d1 migrations list` は履歴の表を作るので検査に使わない。
7. `git status --porcelain` が ` M apps/api/wrangler.production.jsonc` の1行だけであることを確かめる（タグを打つ HEAD に無い変更を build に入れない）。`pnpm --filter @minori/client build:web` のあと、`node scripts/cloudflare-dev.mjs preflight --env production`、`node scripts/cloudflare-dev.mjs dry-run --env production` を実行する。dry-run の bindings が `DB (minori-v2-prod)`・`FILES (minori-v2-prod-files)`・`ASSETS` と vars 4つ（`APP_ENV` が `production`）であることを確かめる。
8. `node scripts/cloudflare-dev.mjs deploy --env production` を実行し、出力の version-id を控える。
9. 下の「本番の受入」を確かめる。
10. `git checkout -- :/apps/api/wrangler.production.jsonc` で戻し、`git status --porcelain` が空なのを確かめてから、手順1の HEAD に `web-prod-YYYYMMDD-N` の注釈付きタグを打って push する（メッセージに version-id と記録先のイシュー）。

### 本番の 2回目以降の deploy と migration

1. 上の手順1と4（置換）を行う。
2. その deploy で新しい migration が入るときは、上の手順6で本番 D1 に当て、履歴を読み戻す。古いコードが新しい schema で動くことを先に確かめる（下の「D1」）。migration を当てずに deploy すると、`preflight`・`deploy` が未適用の migration を名前で示して止める（上の「deploy前のmigrationの確認」）。
3. 上の手順7〜10を行う。

### 本番の rollback

下の「ロールバック」の「Web（Cloudflare Workers）」の手順を、`--config wrangler.production.jsonc --env production` に変えて行う。戻す先の version-id は `git tag -n9 'web-prod-*'` のメッセージから取る。rollback は開発でもまだ実行していない（確認状況は同じ節。HIRANO-719）。作業ツリーで `account_id` を置換し、終わったら `git checkout -- :/apps/api/wrangler.production.jsonc` で戻す。D1 の schema は戻らない（下の「D1」）。データを戻すのは [復旧手順](recovery.md)で、そのときは `minori-v2-prod`・`minori-v2-prod-files`・`minori-v2-prod-files-backup` を対象にする。

### 本番の受入

この表の各行は、[外部ベータ前の確認表](beta-readiness.md)の BR-72〜BR-76 と BR-32 に本人の手順として写してある。結果はそちらの行と HIRANO-731 に書く。

| 確認 | 期待値 |
|---|---|
| `/`・SPA のルート | 200 `text/html` |
| `/api/health` | 200 JSON。`status` が `ok`、`checks` の `database`・`files` が `ok` |
| 存在しない `/api/*`・AASA | 404。SPA へ fallback しない |
| `/ai/shared-form` | HTTP は SPA の fallback で 200 だが、画面は「ページが見つからない」表示になる（本番ビルドにルートが無い） |
| 登録→確認メール→ログイン | Resend に登録したアドレスで1通届き、リンクの URL が本番の固定URL |
| 園参加 | 運営 CLI（[最初の園と owner を作る運営 CLI](owner-bootstrap.md)）を `--remote --config apps/api/wrangler.production.jsonc --env production` で使い（まず対象の表示を確かめ、`--confirm-database minori-v2-prod` を付けて実行し直す）、手順の利用者を owner にした園がホームに出る。2人目の招待は独自ドメインまで Resend が届けないので HIRANO-625 の後 |
| AI 受付 | 本番では Provider が無いので、受付は準備中として拒否され、Run とクレジットの予約が作られない（受付が通るのは HIRANO-610） |
| 開発と分かれていること | 本番で登録した利用者が開発 D1 に無く、開発の利用者で本番にログインできない |
| Secret とログ | `secret list` が名前と型だけを返す。`wrangler tail --config wrangler.production.jsonc --env production` で受入の間のログに、メール本文・確認リンクのトークン・Secret が出ない |

受入のあと、毎時の定期処理が本番で1回動いてから、[本番の障害に気付く](monitoring.md)の「設定する」で本番の知らせを入れる（BR-55）。

### 実施記録

まだない。実施したら日時（JST）・HEAD のコミット・version-id の有無・各受入の結果を書き、ID や Secret の値は書かない。

## iOS の版の下限

職員の iPhone に残った古い build（アプリに同梱した画面）が、API の契約を変えた後に分かりにくい壊れ方をしないよう、API は版の下限より古い iOS アプリからの呼び出しを決まったエラーで止め、画面は「新しい版があります」を出してほかの操作を止める（HIRANO-773）。

状態（2026-12-19 JST）: API の下限と画面は HIRANO-773 で入れた。版を付けて送る側は、iOS アプリの API 呼び出しを担う Native HTTP Bridge（HIRANO-769、PR #465）に入れる予定で、まだ無い。それまでは iOS アプリも版を送らないので、下限を設定しても iOS は止まらない（Web と同じ扱い）。画面側の「iOS アプリの中か」の判定（`apps/client/app/platform/native-app.ts`、HIRANO-831）とは別で、API は見出しの有無だけで見分ける。見出しを付けるのは Bridge なので、二つは同じ「アプリの中」を指す。

### 仕組み

- iOS アプリは API への呼び出しに `x-minori-ios-version`（`CFBundleShortVersionString`、例 `1.2`）と `x-minori-ios-build`（`CFBundleVersion`、TestFlight へ upload した build 番号、例 `30`）を付ける。Web は付けない。名前と比べ方の正本は `packages/contracts/src/ios-app-release.ts`。
- 下限は Worker の環境変数 `IOS_MIN_APP_RELEASE` に、TestFlight の表示と同じ `version (build)` の形で書く（例 `1.2 (30)`）。未設定なら止めない。version は `.` で区切った1〜3個の数で、書かない位は 0 として扱う（`1.2` と `1.2.0` は同じ）。version を数として比べ、同じなら build を比べる。
- 下限より古い版、片方の見出しだけ・形の違う見出しは、`/api/health` を除くすべての `/api/*` で `403` と `{"code":"APP_UPDATE_REQUIRED"}` を返す。ログイン済みでも止まる。見出しのない呼び出し（Web）は下限に関係なく通す。
- `IOS_MIN_APP_RELEASE` の形が違うときは、Web を含む `/api/*`（`/api/health` を除く）を `503`（`APP_RELEASE_POLICY_INVALID`）で止める。黙って下限を外したり、iOS だけを止めたりしないため。`node scripts/cloudflare-dev.mjs check`（`preflight`・`deploy` も同じ検査を通る）は、この形の違う値を deploy の前に拒む。
- 復旧作業で API を止めている間（`MAINTENANCE_MODE`）は、こちらより先にメンテナンスの `503` を返す。古い版の利用者にも、作業が終わってから更新の案内が出る。
- `/api/health` は版の下限を見ない。下限の形が違って全体が `503` のときも health は `ok` を返すので、deploy の後は health に加えて `/api/auth/get-session` が `503`（`APP_RELEASE_POLICY_INVALID`）でないことも確かめる（下の手順の curl）。health の `checks` は D1・R2 の死活に絞り、設定の誤りは deploy 前の `check` で止める。
- 画面は、Session の確認（ホーム・各画面・ログイン・登録・招待）とログインの送信で `403` の `APP_UPDATE_REQUIRED` を受けたら、ほかの導線を出さずに見出し「新しい版があります」と「この版のままでは使えません。TestFlight で minori を更新してください。」（`APP_UPDATE_REQUIRED_MESSAGE`）を出す。
- 制約: アプリを開いたまま下限が上がると、同じ画面の中の操作（AI の生成、2段階認証のコード送信など）は、各機能のふつうの失敗表示になる。更新の案内に替わるのは、次に Session を確かめたとき（別の画面へ移る、開き直す）。登録の送信も同じで、`403` の文をフォームの失敗として出す（メンテナンスの `503` と同じ扱い）。すべての API 応答を1か所で見て案内に替える処理は、画面の通信の入口が1つにまとまる Native HTTP Bridge（PR #465）の後に、版を付けて送る処理と一緒に入れる。

### 契約を壊す変更を出す順番

API の変更は、まず古い画面がそのまま動く形（項目の追加だけ、古い入力も受ける）で出す。古い build を動かし続けられないときだけ、次の順で進める。順番を逆にすると、新しい build が届く前に職員全員が使えなくなる。

1. 新しい契約で動く iOS の build を TestFlight へ上げ、`ios-<version>-<build>` のタグを打つ（上の「リリースの定義」）。外部テスターへの配布（審査を含む）が終わり、職員が更新できる状態になるまで待つ。
2. `apps/api/wrangler.production.jsonc`（開発は `wrangler.dev.jsonc`）の `vars` に `IOS_MIN_APP_RELEASE` を足すか上げて、1 の build の `version (build)` にする PR を出す。値は App Store Connect の表示の build 番号で、リポジトリの `CURRENT_PROJECT_VERSION` ではない。
3. 2 と契約を壊す API の変更を main に入れ、Worker を deploy する。下限が入っていない Worker に契約を壊す変更だけを先に出さない（同じ deploy にまとめるか、下限を先に出す）。
4. 本番の固定URLで、下限より古い版が止まり、下限の版と Web が通ることを確かめる。

   ```bash
   origin='https://minori-v2.<account-subdomain>.workers.dev'
   curl -s -o /dev/null -w '%{http_code}\n' -H 'x-minori-ios-version: 1.2' -H 'x-minori-ios-build: 29' "$origin/api/auth/get-session"   # 403
   curl -s -o /dev/null -w '%{http_code}\n' -H 'x-minori-ios-version: 1.2' -H 'x-minori-ios-build: 30' "$origin/api/auth/get-session"   # 200
   curl -s -o /dev/null -w '%{http_code}\n' "$origin/api/auth/get-session"                                                              # 200
   ```

5. 上げた下限と、止まった版を Linear のイシューに記録する。

下限を下げる・外す（項目ごと消す）のも同じく PR と deploy で行う。Worker を rollback すると、その version の下限に戻る。

### 最新でない版へのお知らせ（今は入れない）

下限以上だが最新でない版に、止めずに「新しい版があります」とだけ知らせる形も考えた。API が最新の版を返し、画面が見比べて帯を出す形になる。外部ベータの間は TestFlight アプリ自体が新しい build を通知し、職員は数人なので、今は入れない。古い build が実際に残って困ったときに、Worker の環境変数（最新の版）と画面の帯を足す。

## ファジングの起点

[HIRANO-543](https://linear.app/dooochi/issue/HIRANO-543) のファジングの起点は、上の方法で求めた最新の `gate-*` タグとする。[factory.md](harness/factory.md) のファジングの流れも、この起点を指す。`gate-*` がまだないあいだは起点がないものとして扱い、main の先頭で回した結果は「起点なし」と記録する。

## ロールバック

### コードの変更（main）

- main への PR は squash マージで入れる運用なので、#263 以降の1つの PR は main 上の1コミットになる。ただしリポジトリの設定では merge commit と rebase も有効なままで、squash は強制されていない。戻すときは、そのコミットを `git revert` する PR を作る。main へ直接 push しない。
- 例外: #262 以前には merge commit で main に入った PR が混ざる（squash のものもある）。merge commit かどうかは `git log -1 --format=%P <sha>` で親が2つあるかで確かめ、merge commit なら親を指定して `git revert -m 1 <sha>` にする（1 は main 側の親）。
- revert PR のタイトルは `revert: <元のタイトル>` とし、元のタイトルにあるイシュー ID（`(HIRANO-N)`）は外す。残すとマージで元のイシューに結び付くため。本文に元の PR 番号、戻す理由、元の Linear イシュー、原因を記録する新しいイシュー（`Part of HIRANO-N`）を書く。元のイシューは Done から戻さず、原因と再発防止を新しいイシューにする。
- 戻す PR が D1 の migration（`packages/db/drizzle/`）を含むときは、migration のファイルを revert の対象から外す。`git revert --no-commit <sha>` のあと `git checkout HEAD -- packages/db/drizzle` をしてからコミットする。schema も戻す必要があるときは、下の「D1」の方針どおり新しい migration を足す。
- revert PR も通常の PR と同じく `pnpm verify` と CI を通す。
- 確認状況: 手順は既存の GitHub の操作だけで成り立つ。この文書の作成時点で実際の revert は行っていない（未確認）。

### Web（Cloudflare Workers）

- 戻し方の第一候補は、Wrangler の `rollback` で戻したい version を指定して戻すこと。[Cloudflare開発環境](cloudflare-development.md)と同じくリポジトリルートで `pnpm --filter @minori/api exec` を通して実行する（実行時のカレントディレクトリは `apps/api` になる）。リポジトリの config の `account_id` はプレースホルダなので、deploy 手順5と同じく作業ツリーで `account_id` を実値に置換してから実行し、終わったら `git checkout -- :/apps/api/wrangler.dev.jsonc` で戻す。手順は次のとおり。
  1. 戻したい開発の `web-*` タグのメッセージから version-id を取る（`git tag -n9 'web-[0-9]*'`。`'web-*'` だと本番の `web-prod-*` も混ざる）。
  2. `pnpm --filter @minori/api exec wrangler deployments list --config wrangler.dev.jsonc --env development` で、その version が残っていることを確かめる（直近の deployment に出ない古い version は `wrangler versions list` で探す。どちらの出力も未確認）。
  3. `pnpm --filter @minori/api exec wrangler rollback <version-id> --config wrangler.dev.jsonc --env development -m "<戻す理由>"` で戻す。
  4. 戻した先のタグと理由を Linear に記録する。rollback では新しいコミットを deploy していないのでタグを打たない。そのため rollback の後は、最新の `web-[0-9]*`（本番は `web-prod-*`）タグがいま動いている版とは限らない。いまの版は `deployments list` と Linear の記録で判断する。
- 戻す範囲に remote D1 の migration を当てた deploy が含まれるときは、Worker を戻しても schema は戻らない。下の「D1」と同じく、古いコードが新しい schema で動くかを先に確かめる。
- 戻す範囲に Durable Object の種類を足した・消した deploy（`wrangler*.jsonc` の `exports` が変わった deploy）が含まれるときは、`rollback` は使えない（[公式の上限](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)）。第二候補で戻す。開発環境では HIRANO-872 の deploy がこれに当たる。
- 第二候補は、戻したいコミットを revert した main を、通常の deploy 手順でもう一度 deploy すること。
- 確認状況: **未確認**。開発環境への初回 deploy は 2026-12-09 に済んだが、`deployments list` と rollback はどちらもまだ実行していない。固定版の Wrangler 4.135.0 に `wrangler rollback [version-id]`（Worker の version を指定して戻す）があることは、`wrangler rollback --help` で確かめた（2026-11-27 と 2026-12-05。`[version-id]`、`--config`、`--env`、`-m` を受け付ける）。実際に戻ること、`--config wrangler.dev.jsonc --env development` で対象を指定できること、Static Assets も一緒に戻るかは、確かめたらこの節を更新する。
- deploy と rollback は Cloudflare への外部変更なので、AGENTS.md の既存の merge・deploy・実費利用の承認条件に従う。実行の前提（対象 account と権限の確認）は [Cloudflare開発環境](cloudflare-development.md)の「開発環境のdeploy手順」を参照する。

### D1（データベース）

- D1 の migration は戻さない。[Database migration](database.md) の Recovery rule どおり、適用済みの migration は編集せず、直すときは新しい migration を足して前へ進める。
- コードだけを revert すると、新しい列や表が残ったままになる。revert する PR が migration を含む場合は、古いコードが新しい schema で動くかを確かめてから revert する。NULL を許すか既定値のある列や、新しい表の追加だけなら古いコードは動く。`NOT NULL` で既定値のない列を足していると、古いコードの INSERT は失敗する。確かめ方は、migration を当てたローカル D1 で、revert 後のコードの `pnpm verify` を通すこと。
- 0042（7つの App の id を足した migration）より前の Worker へ戻すときは、先に運営の画面で、その Worker が知らない App の一時停止をすべて「使えるように戻す」にする。古い Worker は知らない id の停止を1件でも読むと、その園に所属する人の園の一覧を全部失敗にする。
- 確認状況: migration の適用が途中で失敗したときの巻き戻しと再適用は、ローカル D1 の試験で確認済み（[Database migration](database.md)）。適用済みの schema を戻す手段は持たない。remote D1 は未適用で、未確認。
- データを失った・壊したときに D1 を過去の時点へ戻す手順（Time Travel、R2 の合わせ方、公開前の再適用）は [復旧手順と障害の連絡](recovery.md) にある。schema ではなくデータを戻す手順で、migration の方針（前へ進める）は変えない。

### iOS（TestFlight）

- 本人への内部配布（Archive から upload、インストールと更新の確認）は [TestFlight の内部配布](testflight-internal.md) にある。
- 外部テスター（園の職員）への配布の準備と審査に出す情報は [TestFlight の外部配布](testflight-external.md) にある。
- 配布済みの build は取り消さず、直した build を上げ直す。TestFlight で問題の build の配布を止める操作は、所有者が App Store Connect で行う。
- 確認状況: 未確認（TestFlight は未実施）。

## Claude がマージした変更を revert したとき

所有者の指示により、Claude は [GitHub手順の「マージ」](github.md#マージ) の条件を満たした PR を squash マージする。これは所有者がマージを任せている運用で、[factory.md](harness/factory.md) の自動マージの段階（現在は C0）とは別に扱う。そのため factory.md の C0〜C2 の段階はこの節では変えず、同書の止める条件（自動マージした変更を revert したら C0 に戻す）は C2 以降の自動マージが対象で、この運用には直接は当たらない。続けるかどうかは下の手順4のとおり所有者が判断する。

Claude がマージした PR を revert したときは、次の順に進める。

1. 上の「コードの変更」の手順で revert PR を作る。revert PR のマージも、通常の PR と同じ条件に従う。
2. 原因と再発防止のための新しい Linear イシューを作り、元の PR、revert PR、戻した理由、自己レビューとレビュー役がその問題を見落とした理由を記録する。元のイシューは Done から戻さない。
3. 原因を指摘の台帳（harness/mistakes.md）に記録し、`mistake-to-rule` で lint・型・試験・harness のルールに変える。
4. Claude がマージを続けるか、任せる条件を変えるかは所有者が判断する。この文書では決めない。

## まだ確かめていないこと

- Web の `deployments list` と `rollback` の実行（上の「Web（Cloudflare Workers）」の確認状況）。確かめたら同じ節を更新する。
- deploy の出力と `deployments list` のどこに version-id が出るか（上の「Web の deploy」）。
- iOS の TestFlight への提出と `ios-*` タグ（TestFlight は未実施）。
