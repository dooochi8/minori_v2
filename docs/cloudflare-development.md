# Cloudflare開発環境

## 現在の状態

HIRANO-383は、固定のCloudflare仮URLでWeb・APIを検証するための開発環境を定義する。独自ドメイン、本番公開、本番データは対象外。

2026-09-21 JST時点ではWrangler 4.135.0を実行できたが、既存ログインが期限切れのため、account、workers.dev subdomain、既存Worker、D1、R2は未取得である。外部resourceの作成、Secret登録、deployはまだ行っていない。Node 24でWeb build、WorkerとAssetsのdry-run bundle、local routingまでは確認済み。

## 開発環境の契約

| 対象 | 固定値・方針 |
|---|---|
| Wrangler config | `apps/api/wrangler.dev.jsonc` |
| Environment | `development` |
| Worker | `minori-v2-dev` |
| 固定URL | `https://minori-v2-dev.<account-subdomain>.workers.dev` |
| D1 binding / 候補名 | `DB` / `minori-v2-dev` |
| R2 binding / 候補名 | `FILES` / `minori-v2-dev-files` |
| 後続認証で追加予定のWorker Secret | `AUTH_SECRET` |
| 非Secret | `APP_ENV=development` |

`account_id`とD1 `database_id`は意図的に`REPLACE_WITH_...`のままにしている。`scripts/cloudflare-dev.mjs`は、このプレースホルダ、Web build、binding、routingを検査し、未確定状態でdry-runまたはdeployへ進まない。

初期health APIはSecretを使用しないため、現時点ではWorker Secretを必須化しない。`AUTH_SECRET`は後続の認証実装で必要になった時点で環境別に追加する。

Cloudflare API TokenはCI・CLIのdeploy資格情報であり、Workerへ渡すSecretではない。ProviderとメールのSecret名は採用Adapter決定後に追加し、仮の名前や値を先行登録しない。

## Assetsとrouting

`apps/client/build/client`をWorkers Static Assetsとして同じWorkerから配信する。

- 実在するassetはWorkerを通さず配信する。
- assetに一致しないWeb navigationは`index.html`へfallbackする。
- `/api/*`は常にWorkerを先に通し、存在しないAPIをSPAの200応答にしない。
- `/.well-known/apple-app-site-association`もWorkerを先に通す。AASAが未実装ならAPI側で明示的に404を返す。

## 環境分離

Wranglerのnamed environmentでは`vars`、Secrets、D1、R2等が自動継承されない。このため`development`内に現在必要なbindingを明示する。後続でSecretを導入するときも同じenvironment内へ明示する。

ローカル開発はD1/R2とも`remote: false`とし、Cloudflare上の開発データを暗黙に読み書きしない。remote resourceを使う確認は別の明示手順として実施する。本番用resourceはこのconfigへ追加せず、別IssueでWorker、D1、R2、Secretsを別名・別IDで定義する。

## Preview方針

固定URLだけを確認メール、iOS連携、受入試験の基準にする。Versioned Preview URLは公開URLになり、固定callbackには使えず、Preview URLのログにも制約があるため現在は`preview_urls: false`とする。

PR Previewが必要になった場合は、Cloudflare Access、Preview専用D1/R2、Secret投入元、保持・削除、費用上限を先に決める。developmentのD1/R2をPreviewから共有利用しない。

## ローカル確認

依存追加なしで設定構造を確認できる。

```bash
node scripts/cloudflare-dev.mjs check
node --test tests/cloudflare-dev.test.mjs
```

`preflight`は外部接続しない。実account ID、D1 ID、`apps/client/build/client/index.html`が揃うまでは失敗する。

```bash
node scripts/cloudflare-dev.mjs preflight
```

`bundle-check`は一時configへdeploy不可能なdummy account/D1 IDを設定し、`wrangler deploy --dry-run`でWorkerとAssetsをbundleする。Cloudflareへ接続・uploadせず、一時configは終了時に削除する。dummy IDは実resourceの取得証跡にはならない。

```bash
node scripts/cloudflare-dev.mjs bundle-check
```

## 認証回復後の最短手順

以下は対象accountをユーザーが確認し、ログインまたは最小権限Tokenを設定した後に行う。Token値やSecret値をログ、Issue、PRへ貼らない。

1. `pnpm --filter @minori/api exec wrangler whoami`で対象accountと権限を確認する。
2. `pnpm --filter @minori/api exec wrangler d1 list`と`pnpm --filter @minori/api exec wrangler r2 bucket list`で候補名の既存resourceを確認する。
3. Cloudflare Dashboardでaccount subdomainと同名Workerの有無を確認する。
4. resourceが存在しなければ、対象account・作成名・費用条件を確認してからD1/R2を作成する。
5. configの`account_id`と`database_id`だけを実値へ置換し、R2候補名を取得結果と照合する。
6. Web build後に`node scripts/cloudflare-dev.mjs preflight`、続けて`node scripts/cloudflare-dev.mjs dry-run`を実行する。
7. dry-runの対象Worker、D1、R2、Assetsが依頼された開発環境の範囲内であることを再確認してから、`node scripts/cloudflare-dev.mjs deploy`を実行する。
8. 固定URLでWeb asset、health API、存在しない`/api/*`の非SPA応答、AASAの応答を確認し、同じresourceを再取得して記録する。

`dry-run`と`deploy`は`apps/api`に導入されたWranglerを`pnpm --filter @minori/api exec`で呼ぶ。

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

AASAは後続実装前なので、明示的な404が現在の期待値。固定workers.dev URL、実D1/R2 binding、remote migration、Secret、公開ログは認証回復とresource確認後まで未検証である。

## 参考資料

- [workers.dev](https://developers.cloudflare.com/workers/configuration/routing/workers-dev/)
- [Wrangler environments](https://developers.cloudflare.com/workers/wrangler/environments/)
- [Static Assets routing](https://developers.cloudflare.com/workers/static-assets/routing/single-page-application/)
- [Preview URLs](https://developers.cloudflare.com/workers/versions-and-deployments/preview-urls/)
