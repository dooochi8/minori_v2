# 02 アーキテクチャ判断

候補構成はReact Router Framework Mode SPA＋Hono＋Cloudflare Workers＋Better Auth＋D1／Drizzle＋R2＋Capacitor。React RouterのSPA Modeは公式に用意されるが、ビルド時のルート描画を含むため、ブラウザ専用APIを無条件にモジュール直下で呼び出さない。[S06]

これはNext.jsを否定する判断ではない。認証後画面・専用AI App・Web／iOSのUI共有に合わせた候補。認証・SSE・ファイル・園認可をPoCで検証した後に採用を確定する。

## 文書

| ADR | 状態 | 所管 |
|---|---|---|
| [ADR-050](ADR-050-ios-auth.md) | 暫定採用（Keychain＋Native HTTP Bridge）／実機未検証 | iOS認証とリンク復帰 |
| [ADR-051](ADR-051-migrations.md) | 方針承認／D1実証待ち | Drizzle Migration正本 |
| [ADR-052](ADR-052-ai-execution-cost.md) | 方針承認／永続実行方式検証待ち | Run・Attempt・Quota・SSE |
| [ADR-053](ADR-053-deployment-completion.md) | 完了範囲承認／配布未実施 | Cloudflare仮URL・TestFlight |
| [ADR-054](ADR-054-organization-ai-keys.md) | 方針承認／保存と登録の API（HIRANO-810）と受付・実行の切り替え（HIRANO-812）と設定画面・案内（HIRANO-811）と Claude の呼び出し（HIRANO-813）は実装済み、月の線（HIRANO-814）は未実装 | 園ごとの API キーの保存・状態・実行時の読み方 |

旧版ADR-001〜049の番号は再利用しない。旧決定の要約と最新上書きは00のQ索引へ移し、本版の規範本文を正本にする。

## 実行境界

Web・iOSのUI → API／認証境界 → 認可済みFeature Handler → Provider Adapter。
共有するのは契約、UI部品、認証・権限処理、保存、実行制御。Prompt、Tools、出力形式、画面を機能ごとに分ける。LLMでルート先を決める前に、ユーザーが選んだfeatureIdからコードで実行対象を決定する。

Webは固定Cloudflareホストの同一Originから`/api/*`を呼ぶ案を優先する。UIとAPIをソース上で分離しても、Cookie認証のために別ホスト公開を必須にしない。Workerを分ける場合も公開入口の転送で同一Origin化できる設計を検証する。iOSからはHTTPSで同じAPIへ接続し、認証transportはADR-050で選ぶ（暫定はKeychain＋Native HTTP Bridge、実機比較は未了）。

`/api/*`、`/.well-known/apple-app-site-association`、確認リンク、利用規約をSPAのindex.htmlフォールバックに誤転送しない。staging、preview、将来productionでDB・R2・Secrets・Cookie許可Originを分離する。

## 最小構成

Phase 0はWorkers、D1、R2、Better Auth、テキストAI1機能で開始する。Vectorize、RAG、Push、決済、全21機能、本格的多段Workflow、汎用Agentフレームワークは入れない。

長時間継続・切断復旧に必要と判明した場合は、最小のQueue／Outbox処理を実行方式の一部として追加する。ただし「高機能基盤の先行整備」へ拡張しない。AI Gatewayも必須依存とはせず、本文ログ非保存などの制約を満たして利点がある場合に導入する。Gatewayを導入してもアプリ側Usage・認可・Quotaの正本にはしない。

## リポジトリ

`minori-v2`を別リポジトリとする。今回作成したのは文書だけで、リポジトリ作成・Pushは未実施。想定ディレクトリは`apps/client`、`apps/api`、`apps/ios`、`packages/contracts`、`packages/features`、`packages/db`、`docs`。共有パッケージからサーバーSecretをクライアントへimportできない依存境界をテストする。

## Fallback

React Router＋Honoが要件に合わなければNext.js＋Better Auth＋Cloudflare案を再評価する。iOS認証の問題がNext.jsへ変更するだけで解決するとはみなさない。Better Auth＋Capacitor認証が、ADR-050で暫定採用したKeychain＋Native HTTP Bridgeを含めて安全に成立しない場合はiOS配布を止め、Expoなどを別ADRで評価する。認証の正本をWeb／iOSで二重化しない。安全要件を下げて公開しない。
