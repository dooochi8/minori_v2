# 10 一次資料・来歴

確認日：2026-09-21。外部仕様は本資料確認時点のもの。導入時に採用する版・アカウント条件を再検証する。本文の[Sxx]は以下を指す。

| ID | 一次資料 | 本書が参照する範囲 | URL |
|---|---|---|---|
| S01 | Cloudflare workers.dev | 割当サブドメイン、独自ドメインなしの開始、production推奨の区別 | `https://developers.cloudflare.com/workers/configuration/routing/workers-dev/` |
| S02 | Apple Developer Program / Choosing a Membership | 無償実機テストと有償プログラム／App Store Connect／TestFlightの区別 | `https://developer.apple.com/support/compare-memberships/` |
| S03 | Apple: Add internal testers | 内部テスターの資格、Internal Only Buildの制限 | `https://developer.apple.com/help/app-store-connect/test-a-beta-version/add-internal-testers` |
| S04 | Apple: Invite external testers | 外部テスター、初回BuildのTestFlight App Review | `https://developer.apple.com/help/app-store-connect/test-a-beta-version/invite-external-testers` |
| S05 | Apple: Supporting associated domains | AASAとAssociated Domains。Cloudflare仮ホストでの成功を保証する資料ではない | `https://developer.apple.com/documentation/xcode/supporting-associated-domains` |
| S06 | React Router: Single Page App | SPA Mode、ビルド時描画、clientLoader／clientAction | `https://reactrouter.com/how-to/spa` |
| S07 | Better Auth: Drizzle ORM Adapter | Schema生成とDrizzle Migrationへの統合 | `https://better-auth.com/docs/adapters/drizzle` |
| S08 | Better Auth v1.6: Bearer Token Authentication | Cookie以外のBearer利用に関する注意 | `https://better-auth.com/docs/1.6/plugins/bearer` |
| S09 | Cloudflare D1 Database: batch | batchのSQLトランザクション動作 | `https://developers.cloudflare.com/d1/worker-api/d1-database/` |
| S10 | Cloudflare Workers Context | HTTP切断／応答終了後のwaitUntil時間制約とQueue用途 | `https://developers.cloudflare.com/workers/runtime-apis/context/` |
| S11 | Apple: Offering account deletion in your app | 共有済みユーザー生成コンテンツを含むアカウント削除の期待 | `https://developer.apple.com/support/offering-account-deletion-in-your-app/` |
| S12 | Cloudflare D1: Time Travel and backups | Free7日／Paid30日の復旧履歴と保持 | `https://developers.cloudflare.com/d1/reference/time-travel/` |
| S13 | Amazon SES: Request production access | 検証済み送信元・Sandbox制限。SES採用の確定ではない | `https://docs.aws.amazon.com/ses/latest/dg/request-production-access.html` |
| S14 | Capacitor 8.5.2: `server.url`（cli/src/declarations.ts） | live-reload用で本番用途を想定しない旨。ADR-050の暫定採用で外部Web読込のCookie構成を軸にしない根拠 | `https://github.com/ionic-team/capacitor/blob/8.5.2/cli/src/declarations.ts` |

S15〜S21 は CR-027 のために 2026-12-27 に確認した。S18〜S21 は、作業環境から公式ページを開けず、検索結果の引用と二次情報だけで確かめた。実装の前に公式ページを読み直す。S22〜S24 は HIRANO-813 のために 2026-12-28 に確認した。S25 は HIRANO-850 のために 2026-12-29 に確認した。S26〜S28 は HIRANO-884 が写した設計書（`docs/implementation/manual-rag.md`）のために 2026-12-29 に確認した。S27・S28 は公式ページを開けず、検索結果だけで確かめたので、HIRANO-886 の前に読み直す。S29 は HIRANO-872 が 2026-12-29 に公式ページの本文で確認したもので、HIRANO-871 が写した。

| ID | 一次資料 | 本書が参照する範囲 | URL |
|---|---|---|---|
| S15 | Claude API: Errors | 400・401・402・403・429・529 の意味 | `https://platform.claude.com/docs/en/api/errors` |
| S16 | Claude API: Rate limits | 自分で決めた支出上限は400、月の上限は429と `enforced_spend_limit_reached` | `https://platform.claude.com/docs/en/api/rate-limits` |
| S17 | Anthropic: Commercial Terms of Service（2025-06-17 版） | 顧客のデータを学習に使わない。アカウントでの利用は顧客の責任 | `https://www.anthropic.com/legal/commercial-terms` |
| S18 | Gemini API: Additional Terms of Service（未読、検索の引用） | 請求先の有無による、入力の製品改善への利用の違い | `https://ai.google.dev/gemini-api/terms` |
| S19 | Gemini API: Using API keys（未読、検索の引用と開発者の報告） | 新しい形のキー（`AQ.` で始まる） | `https://ai.google.dev/gemini-api/docs/api-key` |
| S20 | Cloudflare: Secrets Store（未読、検索の引用） | 1アカウントあたりの Secret の数の上限（100件、ベータ） | `https://developers.cloudflare.com/secrets-store/manage-secrets/` |
| S21 | Gemini API: Logs and datasets（未読、二次情報の報道と検索の引用） | 2026-10-26 以降の有料プロジェクトで入力と結果が既定で保存されること、要求ごとの `store: false` | `https://ai.google.dev/gemini-api/docs/logs-datasets` |
| S22 | Claude API: Create a Message | 要求と応答の形、終了理由、`error_code` の一覧（契約の上限の `contract_spend_limit_reached`） | `https://platform.claude.com/docs/en/api/messages/create` |
| S23 | Claude API: Pricing | モデルごとの単価、推論の場所を選んだときの割増 | `https://platform.claude.com/docs/en/about-claude/pricing` |
| S24 | Claude API: Structured outputs | 出力の形に使える指定 | `https://platform.claude.com/docs/en/build-with-claude/structured-outputs` |
| S25 | Claude API: Web search tool | ウェブ検索の料金（1,000回10ドルと、検索で増えるトークンの分。失敗した検索は請求されない）、組織の管理者が検索を無効にできること | `https://platform.claude.com/docs/en/agents-and-tools/tool-use/web-search-tool` |
| S26 | Claude API: Vision | 画像を URL で渡せること、画像の大きさとトークンの数え方（園マニュアルAI のスキャンの読み取り） | `https://platform.claude.com/docs/en/build-with-claude/vision` |
| S27 | Cloudflare D1: Limits・Pricing（未読、検索の引用） | 無料プランの上限（1つの DB が500MB、読みが1日500万行、書きが1日10万行）。スキャンの1日の上限と、5割で知らせる線の元 | `https://developers.cloudflare.com/d1/platform/limits/`、`https://developers.cloudflare.com/d1/platform/pricing/` |
| S28 | Cloudflare R2: Pricing（未読、検索の引用） | 無料枠の10GB。1園1GB を超える登録を断る理由 | `https://developers.cloudflare.com/r2/pricing/` |
| S29 | Cloudflare Durable Objects: Alarms・Limits・Pricing | アラームの長さと再実行、無料プランの保存の型と枠（チャットの実行） | `https://developers.cloudflare.com/durable-objects/api/alarms/`、`https://developers.cloudflare.com/durable-objects/platform/limits/`、`https://developers.cloudflare.com/durable-objects/platform/pricing/` |

## 内部資料

| 入力 | 役割 |
|---|---|
| minori-v2-requirements-v0.5.md | Q1〜Q60までの基準。誤り・未検証事項をそのまま承認しない |
| minori-v2-requirements-review-v0.5.md | P0不足と文書分割の検討材料 |
| この会話のQ61〜Q81への回答 | 本更新の最新のユーザー決定 |

Q63・Q70・Q77等は最新回答を優先。旧文書の記述を根拠に最新の選択を反転しない。今回リポジトリ全体やDify本体を再調査したとは主張しない。

## 元ファイルhash

- `minori-v2-requirements-v0.5.md` SHA-256: `83af8f820a73464c34c61a8c4496b2fe94decffcefd511c49bc6754213f5e86d`
- `minori-v2-requirements-review-v0.5.md` SHA-256: `cd8fcb04c8da1064bd26f29f5c9b9db6a138b2cee105f450fe3f2ef280cdc3e2`
