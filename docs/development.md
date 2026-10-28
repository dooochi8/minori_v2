# Development workflow

## Repository settings

- GitHub repositoryはprivate。
- 開発タスクはGitHub Issues、進捗は [共有Project #3](https://github.com/users/dooochi8/projects/3) のStatusへ集約する。[現行手順](github.md) を使い、GitHub Free・追加予算0を維持する。
- merge commitは無効、squash mergeとrebase mergeは有効。
- マージ後の作業ブランチは自動削除する。
- 現在のGitHubプランではprivate repositoryのbranch protectionを設定できない。プラン変更までは `AGENTS.md` の「初期セットアップ以外はPR経由」を運用ルールとして守る。

## Before implementation

1. `gh issue list --repo dooochi8/minori_v2 --state all --limit 1000` で同じ成果のIssueを確認し、対象をviewで読む。旧IDは `github-issue-map.json` で解決する。
2. 既存Issueがなければ、目的、範囲、完了条件、参照・依存を本文ファイルに記載し、native ghの `--repo dooochi8/minori_v2` と `--body-file` で起票して読み戻す。3repoの新規IssueすべてをUIで共有Project #3へ追加し、Issue URLとStatusを確認する。
3. Project StatusをUIで `In Progress` にして読み戻し、`codex/issue-123-short-slug` 形式のブランチを作る。Issueのopen/closedとは分けて管理する。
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

Phase 0合格前にCore 6全体、全21 AI App、園マニュアルRAG、Push通知、決済、園内チャット、本格的音声処理、本番App Store審査提出へ広げない。

## During implementation

- 機能・成果単位をIssueとし、実装手順だけでIssueを細分化しない。
- 担当、依存関係、検証、再開の単位が分かれる場合だけSub-issueやworktreeへ分ける。
- 同じファイルや同じ外部システムへの競合する並列作業を避ける。
- 依頼範囲内で実装と検証まで進め、結果を変える未確定判断だけ確認する。

## Pull request

- PR本文に `Refs #N` を含める。受入未達の自動closeキーワードは使わない。
- 目的、変更内容、対象外、検証結果、画面変更、リスク、残課題を記載する。
- 画面を変えるPRは、操作動画を本文かコメントに付ける。画面を変えないPRには付けない。動画ファイルはGitに入れない。
- 検証未実施項目を成功として扱わない。

## Completion

1. 必要なテスト、lint、build、手動確認を行う。
2. merge・deploy・実費利用の既存承認条件を維持し、必要な実環境確認を行う。PRマージ単独で完了扱いしない。
3. GitHub Issueへ本文ファイルで変更内容、検証結果、未解決事項、成果物をコメントし、再取得する。
4. 人の確認待ち・必要な検証未達はProject Status `In Review`。完了条件を満たしたらUIで `Done` にして読み戻し、Issueをcompletedでcloseして再取得する。受入未達はopenのままにする。
5. GitHub Issue・Project・PRのID・状態・内容を再取得して確認する。書込結果が不明なら現在値を読み、盲目的に再試行しない。Project権限不足はUIで対応し、token/scope追加・Actions・有料アプリを要求しない。

## Commands

SETUP-03/04時点のworkspace検証コマンド。`pnpm verify` は以下のlint、workspace境界検査、typecheck、test、buildをすべて順番に実行する。buildはTypeScript project references、React Router SPA build、Worker dry-run buildを実行し、Cloudflareへdeployしない。

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm lint
pnpm check:boundaries
pnpm typecheck
pnpm test
pnpm build
pnpm verify
```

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

iOS shellは別のReact UIを持たず、`apps/client/build/client` をローカルbundleとして使用する。Web buildとnative依存の同期は次でまとめて行う。

```bash
pnpm ios:sync
DEVELOPER_DIR=/Users/norihitohirano/Downloads/Xcode.app/Contents/Developer \
  xcodebuild -workspace apps/ios/ios/App/App.xcworkspace \
  -scheme App -sdk iphonesimulator -configuration Debug \
  -destination 'platform=iOS Simulator,name=iPhone 17 Pro,OS=26.2' \
  build CODE_SIGNING_ALLOWED=NO
```

Capacitor 8のiOS buildにはXcode 26.0以上が必要。このshellはCocoaPodsをnative依存管理に使用する。上記はこのMacの署名済みXcode 26.2をコマンド単位で指定し、グローバルの `xcode-select` は変更しない。App Store/TestFlight送信とCloudflare外部deployはこのIssueの対象外。

## Continuous integration

Pull Requestの作成・更新時に `.github/workflows/ci.yml` がNode.js 24／pnpm 11で同じ検査を実行する。各検査は独立したstepとして失敗時にjobを停止し、`continue-on-error` は使わない。job上限は20分。第9波のhosted runnerではAPI約378秒・DB約187秒に準備等が加わり、旧10分上限でbuild前に停止したため、いったん15分へ延長した（CI run `36429204245`）。HIRANO-476 では既存のAPI suiteが530秒と659秒、続くDB suiteは要約まで無出力で約173秒だった。15分上限はAPIが遅いとき、その無出力の区間でjobを打ち切る（run `38866751408`）。20分へ上げた再実行はAPI 676秒、DB 165秒のあとbuildまで完了した（run `38869099405`）。必須検査の省略や失敗無視は行わない。

GitHub Actionsの権限は `contents: read` のみに限定する。依存関係は `pnpm install --frozen-lockfile` で固定し、pnpm storeをlockfile基準でcacheする。workflowからSecretを参照せず、ログやartifactへSecretを渡さない。将来Secretが必要な検査を追加する場合は、値ではなく必要な名前・権限・マスク方法を先に文書化する。
