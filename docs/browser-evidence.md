# クラウド開発のブラウザ証跡

Webアプリを実ブラウザで操作し、動画・画面・テスト結果を残す。S3/R2に保存した動画URLをPRの証跡コメントへ掲載する。共通部品の正本は`browser-evidence/`で、`dev-base`の同名スキルから移植した。外部サービスの利用契約、バケット作成、公開権限変更はこのコードには含めない。

## 最初の縦切り

現在のシナリオは次の2件。テストはAPIをmockせず、実React Router UIとlocal Worker/D1/R2を使う。

- 登録フォームから合成アカウントを作成し、確認待ち受付が表示される。未確認アカウントのログインが403で拒否され、Session Cookieが発行されない。
- 未ログインのホームからログイン・登録画面へ進み、不正なメール入力でエラーが表示される。

実メール、実Provider、実園データ、remote D1/R2、iOS実機はこの検証に含まない。園選択や確認済みSessionの操作は、今後の変更に合わせてシナリオを追加する。

## 起動と録画

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install --with-deps chromium
pnpm evidence:prepare
pnpm evidence
```

ブラウザ配布先へ通信できないクラウドでは、導入済みのツールを明示する。

```sh
BROWSER_EVIDENCE_EXECUTABLE_PATH=/usr/bin/chromium \
BROWSER_EVIDENCE_SYSTEM_FFMPEG=/usr/bin/ffmpeg pnpm evidence
```

Webは`http://localhost:15173`、APIは`http://127.0.0.1:18787`。`reuseExistingServer: false`で既存サーバーの再利用を拒否する。APIは起動ごとに新しい一時ディレクトリを作り、専用のlocal D1/R2へmigrationする。既存の`.dev.vars.development`やdevelopment DBは使わない。一時署名キーはrun専用に生成し、終了時に設定とDBを片付ける。

成功・失敗ともWebM動画を残す。成功画面と失敗画面はPNG。出力はGit管理外の`.artifacts/browser-evidence/run-.../`で、`latest.json`に最新runの場所を記録する。`manifest.json`はテスト結果、ファイルchecksum、head SHA、未コミット変更の有無を記録し、`summary.md`はローカルで読める検証結果になる。失敗・skip・動画未生成・実行中断を成功にしない。

PR掲載用にはcommit後に録画し直す。未コミットの試作録画はローカル確認・dry-runには使えるが公開は拒否する。

## ストレージ接続

設定名・S3/R2 endpoint・最小権限・dry-runは[共通の接続手順](../browser-evidence/references/setup.md)を参照。アプリの`FILES`とは別の証跡用バケットを使う。公開URLに直接アクセスできる構成が必要で、署名付き閲覧URLの発行は未実装。

GitHub Environment `browser-evidence`に次を設定する。

- Variables: `EVIDENCE_S3_ENDPOINT`、`EVIDENCE_S3_BUCKET`、`EVIDENCE_PUBLIC_BASE_URL`、`EVIDENCE_S3_REGION`、`EVIDENCE_KEY_PREFIX`。
- Secrets: `EVIDENCE_S3_ACCESS_KEY_ID`、`EVIDENCE_S3_SECRET_ACCESS_KEY`。一時AWS認証の場合だけ`EVIDENCE_S3_SESSION_TOKEN`。
- Repository Variable: `BROWSER_EVIDENCE_PUBLISH_ENABLED=true`。設定前は公開jobをskipする。

ローカルのdry-runはキーを必要とせず、接続先・バケット・公開URLだけ必要。

```sh
python3 browser-evidence/scripts/publish.py \
  --manifest "$MANIFEST" --expected-sha "$HEAD_SHA" --dry-run
```

ストレージ保存とPR掲載は明示して実行する。

```sh
python3 browser-evidence/scripts/publish.py \
  --manifest "$MANIFEST" --expected-sha "$HEAD_SHA" \
  --publish --comment --repo dooochi8/minori_v2 --pr "$PR_NUMBER"
```

クラウドから直接行う場合はS3/R2 endpoint、公開URL、`api.github.com`への通信許可、ストレージの書込認証、`gh`のPRコメント権限が必要。値をチャット・Git・Issue・ログへ保存しない。

## GitHub Actions

1. `browser-evidence.yml`がPRのheadをcheckoutし、Secretなし・read-onlyでアプリを実行する。
2. 動画・PNG・manifestだけを7日保持のActions成果物へ渡す。rawのエラー詳細、trace、Cookie、サーバーログは渡さない。
3. `publish-browser-evidence.yml`が同一リポジトリの現在のPRを特定し、default branchの公開コードで入力を検証する。
4. head SHAとchecksumを確認し、S3/R2へSigV4 PUTで保存する。公開URLの閲覧可否とContent-Typeも確認する。
5. 現在のheadを再確認して、Actions botの証跡コメントを作成・更新し、同じコメントを読み戻す。

公開workflowはdefault branchへ取り込まれた後に`workflow_run`で動く。fork PRや古いheadの録画は公開しない。外部動画はリンクで掲載し、GitHubのインライン再生は保証しない。

## ハーネス自体の確認

```sh
pnpm test:evidence:harness
node --test tests/browser-evidence-api.test.mjs
./scripts/sync-skills.sh --check
```

S3/R2の実PUT、公開URLの閲覧、GitHub Actionsの実run、PRコメントは接続後に確認する。mockで通ったことを外部保存済み・PR掲載済みとは扱わない。
