# Development workflow

## Repository settings

- GitHub repositoryは public（2026-12-13 に公開。それまでは private）。
- 実装イシューは [Linear](linear.md)、PR・CI・レビュー・マージは [GitHub](github.md)。GitHub Pro（2026-11-23から）を維持する。Actions は larger runners を使わない（理由は [GitHub手順の CI](github.md#ci)）。追加予算は0とする。共有 GitHub Project #3 は実装進捗の正本にしない。
- merge commitは無効、squash mergeとrebase mergeは有効。
- マージ後の作業ブランチは自動削除する。
- main ブランチの保護（ruleset「main protection」、必須チェック `CI result`）の現在の設定は [GitHub手順の CI](github.md#ci) に書く。手元の push は、[push 前の検査](#push-前の検査) が main 宛てを拒否する。

## Before implementation

1. 同じ成果の既存 Linear イシューを [Linear手順](linear.md) で確認する。2026-10-28時点の旧IDは `github-issue-map.json` が GitHub Issue を示す。取得できないことを不存在にしない。
2. 既存がなければ、着手前に Linear へ機能・成果単位で起票し、返った ID・URL・本文を読み戻す。新規の実装 GitHub Issue は作らない。共有 GitHub Project #3 には追加しない。
3. Linear の状態を In Progress にして読み戻し、`codex/issue-123-short-slug` 形式のブランチを作る。
4. `docs/requirements/v0.7/11-requirements-traceability.md` から関連要件IDとTest IDを確認する。
5. 仕様や設計判断が必要なら、コードより先に `docs/` へ記録する。

## Phase 0 candidate stack

次の構成は採用済みではなく、Phase 0で検証する第一候補。

- React 19 + TypeScript
- React Router v7 Framework Mode（SPA Mode）
- Hono on Cloudflare Workers
- Better Auth + Organization plugin
- Cloudflare D1 + Drizzle ORM
- Cloudflare R2
- Capacitor 8
- Claude API / Gemini API
- Zod + JSON Schema

重大な不適合があれば、要件を下げずにADRへ結果を記録し、Next.js案、Native Bridge、Expo等を再評価する。

## Phase 0 order

1. 開発基盤とモノレポ
2. D1・Drizzle・Better Auth Web認証
3. iOS認証3方式の比較PoCとADR
4. 園分離、招待、R2、AI実行、Usage台帳、SSE、オフライン下書き
5. Cloudflare仮URL、Xcode実機、TestFlight
6. `docs/requirements/v0.7/08-phase0-test-plan.md` による合否判定

Phase 0合格前にCore 6全体、全21 AI App、Push通知、決済、園内チャット、本格的音声処理、本番App Store審査提出へ広げない。園マニュアルAI（RAG）の着手と公開の条件は、要件のREQ-LATER-01に従う。

## During implementation

- 機能・成果単位をIssueとし、実装手順だけでIssueを細分化しない。
- 担当、依存関係、検証、再開の単位が分かれる場合だけSub-issueやworktreeへ分ける。
- 同じファイルや同じ外部システムへの競合する並列作業を避ける。
- 依頼範囲内で実装と検証まで進め、結果を変える未確定判断だけ確認する。

## Pull request

- PR本文に対応する Linear イシュー ID（例 `HIRANO-123`）を書く。PR がイシューの完了条件をすべて満たすときだけ、タイトルに `(HIRANO-123)` を書く（マージで自動的に Done になる）。PR の外に完了条件が残るときは、タイトルに ID を入れず、本文に `Part of HIRANO-123` と書く。既存 GitHub Issue に触れるときは、受入完了まで `Refs #N` とし、自動closeキーワードを使わない。
- 目的、変更内容、対象外、検証結果、画面変更、リスク、残課題を記載する。
- 画面を変えるPRは、操作動画を本文かコメントに付ける。画面を変えないPRには付けない。動画ファイルはGitに入れない。
- テスト結果・操作手順と結果・スクリーンショット・状態遷移図は、[GitHub手順の「検証成果物」](github.md#検証成果物)の形でPR本文の「検証成果物」に置く。
- 検証未実施項目を成功として扱わない。

## Completion

1. 必要なテスト、lint、build、手動確認を行う。
2. merge・deploy・実費利用の既存承認条件を維持し、必要な実環境確認を行う。実環境確認が残るPRは、本文に `Part of HIRANO-123` と書いてマージ時の自動 Done を避ける。
3. 変更内容、検証結果、未解決事項、成果物を Linear イシューに記録し、同じイシューを読み戻す。
4. 人の確認待ち・必要な検証未達は Linear の In Review。完了条件と必要な実環境確認を満たしたら Done にして読み戻す。受入未達のまま Done にしない。既存 GitHub Issue は追跡先の変更を理由に close しない。
5. Linear イシューと PR の ID・状態・内容を再取得して確認する。書込結果が不明なら現在値を読み、盲目的に再試行しない。

## Commands

SETUP-03/04時点のworkspace検証コマンド。`pnpm verify` は履歴の確認のあと、以下のlint、workspace境界検査、ハーネス検査（`harness.config.json`、[規範](../AGENTS.md#エージェント行動規範ハーネス)）、画面文言の取り残しの検査（[手順](verification.md#画面文言の取り残し)）、typecheck、test、buildをすべて順番に実行する。buildはTypeScript project references、React Router SPA build、開発ビルド限定の画面が本番のルートに入っていないことの検査（`pnpm check:production-routes`。`build:web` の直後に走るので `ios:sync` も対象。`NODE_ENV=development` で build すると見本画面が入り失敗する）、Worker dry-run buildを実行し、Cloudflareへdeployしない。

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm check:history
pnpm lint
pnpm check:boundaries
pnpm check:harness
pnpm check:copy-orphans
pnpm typecheck
pnpm test
pnpm build
pnpm verify
```

### Node.js 24 とクローンの準備

`.nvmrc` は `24`、`package.json` の `engines` は Node.js 24 と pnpm 11 を求める。Node.js が 24 でなければ、リポジトリのルートで動かす `pnpm install`・`pnpm` のスクリプト・`pnpm --filter` は `ERR_PNPM_UNSUPPORTED_ENGINE` で止まる（`pnpm-workspace.yaml` の `engineStrict`）。止まったら nvm で 24 を入れて切り替える。依存を入れたあとの、`apps/*`・`packages/*` の中で直接動かすスクリプト、ルートの `pnpm exec`、`node scripts/...` は止まらない。pnpm 11 は `.npmrc` から認証・レジストリ・ネットワークの設定だけを読むので、pnpm の設定は `pnpm-workspace.yaml` に書く。Claude のクラウド環境は既定が Node.js 22 で、nvm は `/opt/nvm` にある。エージェントのシェルでは `NVM_DIR` が空のことがあるため、`nvm.sh` が実在する場所を選んで読む。`nvm install 24` は `$NVM_DIR/versions/node/v24.*` に入れる。

```bash
for dir in "${NVM_DIR:-}" /opt/nvm "$HOME/.nvm"; do
  if [ -s "$dir/nvm.sh" ]; then export NVM_DIR="$dir"; break; fi
done
. "$NVM_DIR/nvm.sh"
nvm install 24
node -v
```

切り替えはそのシェルの中だけで効く。コマンドごとに新しいシェルが始まる環境では、毎回同じ手順の最後を `nvm use 24` にして先に実行する。

`pnpm verify` と `pnpm test:root` は最初に `pnpm check:history` で履歴を確かめる。浅いクローン（`git rev-parse --is-shallow-repository` が `true`）では Phase 0 証跡の試験が基点の祖先関係を検証できないため、lint や試験より前に止まり `git fetch --unshallow` を案内する。案内どおり完全履歴を取得してから再実行する。試験は skip しない。CI は Root tests を回す `Lint, typecheck, root tests, and build` の job だけ `fetch-depth: 0` で完全履歴を取得する。

### push 前の検査

`pnpm install` は `prepare` で `git config core.hooksPath .githooks` を設定し、`.githooks/pre-push` を有効にする。すでに `core.hooksPath` を別の場所に設定している clone は変えない。pnpm 11 は依存が最新のとき `prepare` を走らせないので、既存の clone では一度だけ `pnpm run prepare` を実行する。CI（`CI` が設定された環境）では設定しない。

main 宛ての push は、検査を走らせる前に拒否する。ほかの push では、毎回 `pnpm lint`、`pnpm check:boundaries`、`pnpm check:harness`、`node scripts/mistakes-check.mjs`（指摘の台帳の形式と2回目の扱い）、`pnpm typecheck`、`pnpm check:banned-global`（型で参照先を解決する禁止ルール、HIRANO-737）を順に走らせ、最初の失敗で push を止める。全体の試験と build は CI に任せる。2026-11-16 の計測では、台帳と banned-global の検査を足す前の4件が通るまで26.7秒、`any` を含む変更は lint で4秒で止まった（HIRANO-513）。2026-12-23 のクラウド環境の計測では `pnpm check:banned-global` 単体が約10秒。手で走らせるときは `pnpm check:pre-push`。

`git push --no-verify` はフックを飛ばすが、同じ検査は CI でも走るため、失敗を遅らせるだけになる。人が緊急時に使う場合も、CI の結果を待ってからマージする。

D1 Schemaを変更するときはDrizzle Migrationを生成し、ローカルD1で空DB・upgrade・失敗復旧・SQLite制約を検証する。remote databaseへは接続しない。

```bash
pnpm --filter @minori/db db:generate
pnpm test:db
```

Migrationの正本、禁止操作、復旧手順は [Database migration](./database.md) を参照する。

WebとAPIを別々のterminalで起動すると、Webの `/api` はローカルWorkerへproxyされる。
APIは`apps/api/wrangler.dev.jsonc`の`development`環境を`--local`で起動し、D1／R2の`remote: false`を維持する。初回は`.dev.vars.example`を`.dev.vars.development`へ複製して32文字以上のローカル専用`AUTH_SECRET`を設定し、同じ設定ファイルのlocal D1へmigrationを適用する。Web proxy用の許可Originはdevelopmentに限り`http://localhost:5173`へ固定し、本番の同一Origin制約を緩めない。placeholderのCloudflare IDはlocal実行では外部接続に使わず、deploy preflightでは引き続き拒否する。

```bash
cp -n apps/api/.dev.vars.example apps/api/.dev.vars.development
pnpm --filter @minori/api exec wrangler d1 migrations apply minori-v2-dev \
  --config wrangler.dev.jsonc --env development --local
pnpm dev:api
pnpm dev:web
curl http://127.0.0.1:8787/api/health
```

実アプリを操作して証跡を残すときは、run専用のローカルD1/R2とポートで client と api を起動するドライバを使う。手順は [ランタイム検証](../.agents/skills/verify/references/runtime.md)、全体像は [検証パイプライン](harness/README.md)。

```bash
pnpm drive launch
pnpm drive doctor
pnpm drive seed-user --verified --garden 検証ひまわり園 --role owner
pnpm drive run screens-smoke
pnpm drive cleanup
pnpm feature-map --write
```

iOS shellは別のReact UIを持たず、`apps/client/build/client` をローカルbundleとして使用する。Web buildとnative依存の同期は次でまとめて行う。

```bash
pnpm ios:sync
DEVELOPER_DIR=$HOME/Downloads/Xcode.app/Contents/Developer \
  xcodebuild -workspace apps/ios/ios/App/App.xcworkspace \
  -scheme App -sdk iphonesimulator -configuration Debug \
  -destination 'platform=iOS Simulator,name=iPhone 17 Pro,OS=26.2' \
  build CODE_SIGNING_ALLOWED=NO
```

Capacitor 8のiOS buildにはXcode 26.0以上が必要。このshellはCocoaPodsをnative依存管理に使用する。上記はこのMacの署名済みXcode 26.2をコマンド単位で指定し、グローバルの `xcode-select` は変更しない。App Store/TestFlight送信とCloudflare外部deployはこのIssueの対象外。

## Continuous integration

Pull Requestの作成・更新時に `.github/workflows/ci.yml` がNode.js 24／pnpm 11で同じ検査を実行する。各検査は独立したstepとして失敗時にjobを停止し、`continue-on-error` は使わない。job上限は20分。第9波のhosted runnerではAPI約378秒・DB約187秒に準備等が加わり、旧10分上限でbuild前に停止したため、いったん15分へ延長した（CI run `36429204245`）。HIRANO-476 では既存のAPI suiteが530秒と659秒、続くDB suiteは要約まで無出力で約173秒だった。15分上限はAPIが遅いとき、その無出力の区間でjobを打ち切る（run `38866751408`）。20分へ上げた再実行はAPI 676秒、DB 165秒のあとbuildまで完了した（run `38869099405`）。必須検査の省略や失敗無視は行わない。

GitHub Actionsの権限は `contents: read` のみに限定する。依存関係は `pnpm install --frozen-lockfile` で固定し、pnpm storeをlockfile基準でcacheする。workflowからSecretを参照せず、ログやartifactへSecretを渡さない。将来Secretが必要な検査を追加する場合は、値ではなく必要な名前・権限・マスク方法を先に文書化する。
