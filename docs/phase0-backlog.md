# Phase 0 backlog

要件定義 v0.6 を旧Linear Projectへ移した時点の履歴対応表です。現在の実装イシューの正本は [Linear の minori_v2](https://linear.app/dooochi/project/minori-v2-30a272d6c662) で、手順は [linear.md](linear.md) です。以下の状態は移行当時の保存値であり、現在の進捗を表しません。2026-10-28時点の GitHub 移行先は [移行対応表](github-issue-map.json)。要件IDとの対応は各Issueの「関連要件ID」と11を参照。

- Project: [minori_v2](https://linear.app/dooochi/project/minori-v2-30a272d6c662)
- Project Milestone: `Phase 0 - Technical Validation`
- 移行管理: [HIRANO-371](https://linear.app/dooochi/issue/HIRANO-371/要件定義v06をリポジトリとlinearへ移行する)
- 初期Backlog: 親Issue 8件、Sub-issue 15件
- 既存Issue再利用: HIRANO-370をSETUP-01として親Issueへ接続
- 状態: HIRANO-370のみDone、移行管理はIn Progress、未着手IssueはTodo

## Parent issues

| Key | Linear | 内容 |
|---|---|---|
| EPIC-00 | [HIRANO-372](https://linear.app/dooochi/issue/HIRANO-372/epic-00-開発基盤) | 開発基盤 |
| EPIC-01 | [HIRANO-373](https://linear.app/dooochi/issue/HIRANO-373/epic-01-better-authwebios認証poc) | Better Auth・Web・iOS認証PoC |
| EPIC-02 | [HIRANO-374](https://linear.app/dooochi/issue/HIRANO-374/epic-02-園メンバーマルチテナント) | 園・メンバー・マルチテナント |
| EPIC-03 | [HIRANO-375](https://linear.app/dooochi/issue/HIRANO-375/epic-03-ai-orchestrator最小実装) | AI Orchestrator最小実装 |
| EPIC-04 | [HIRANO-376](https://linear.app/dooochi/issue/HIRANO-376/epic-04-usageクレジット原価管理) | Usage・クレジット・原価管理 |
| EPIC-05 | [HIRANO-377](https://linear.app/dooochi/issue/HIRANO-377/epic-05-r2ファイルオフライン下書き) | R2・ファイル・オフライン下書き |
| EPIC-06 | [HIRANO-378](https://linear.app/dooochi/issue/HIRANO-378/epic-06-webiosアプリシェル) | Web・iOSアプリシェル |
| EPIC-07 | [HIRANO-379](https://linear.app/dooochi/issue/HIRANO-379/epic-07-phase-0合否判定) | Phase 0合否判定 |

## Initial sub-issues

| Key | Linear | Parent | 内容 |
|---|---|---|---|
| SETUP-01 | [HIRANO-370](https://linear.app/dooochi/issue/HIRANO-370/setup-01-minori-v2リポジトリと開発運用を初期化する) | HIRANO-372 | リポジトリと開発運用の初期化（完了済み） |
| SETUP-02 | [HIRANO-380](https://linear.app/dooochi/issue/HIRANO-380/setup-02-pnpm-workspaceとモノレポ構成を作成する) | HIRANO-372 | pnpm workspaceとモノレポ構成 |
| SETUP-03 | [HIRANO-381](https://linear.app/dooochi/issue/HIRANO-381/setup-03-webapiiosの最小アプリを起動する) | HIRANO-372 | Web・API・iOSの最小アプリ |
| SETUP-04 | [HIRANO-382](https://linear.app/dooochi/issue/HIRANO-382/setup-04-linttypechecktestbuildのciを構築する) | HIRANO-372 | Lint・TypeCheck・Test・BuildのCI |
| SETUP-05 | [HIRANO-383](https://linear.app/dooochi/issue/HIRANO-383/setup-05-cloudflare開発環境と仮ドメインを設定する) | HIRANO-372 | Cloudflare開発環境と仮ドメイン |
| DB-01 | [HIRANO-384](https://linear.app/dooochi/issue/HIRANO-384/db-01-d1とdrizzle-migrationを構築する) | HIRANO-373 | D1とDrizzle Migration |
| AUTH-01 | [HIRANO-385](https://linear.app/dooochi/issue/HIRANO-385/auth-01-better-authのschemaをdrizzleへ統合する) | HIRANO-373 | Better Auth Schema統合 |
| AUTH-02 | [HIRANO-386](https://linear.app/dooochi/issue/HIRANO-386/auth-02-webのメールパスワード登録を実装する) | HIRANO-373 | Web登録 |
| AUTH-03 | [HIRANO-387](https://linear.app/dooochi/issue/HIRANO-387/auth-03-メール確認フローを実装する) | HIRANO-373 | メール確認 |
| AUTH-04 | [HIRANO-388](https://linear.app/dooochi/issue/HIRANO-388/auth-04-webのログインログアウトsession復yuanを実装する) | HIRANO-373 | Web Session復元・失効 |
| AUTH-IOS-01 | [HIRANO-389](https://linear.app/dooochi/issue/HIRANO-389/auth-ios-01-capacitorアプリをxcodeで実機起動する) | HIRANO-373 | Capacitor実機起動 |
| AUTH-IOS-02 | [HIRANO-390](https://linear.app/dooochi/issue/HIRANO-390/auth-ios-02-webview-cookie-session方式を検証する) | HIRANO-373 | WebView Cookie Session方式 |
| AUTH-IOS-03 | [HIRANO-391](https://linear.app/dooochi/issue/HIRANO-391/auth-ios-03-keychainnative-http-bridge方式を検証する) | HIRANO-373 | Keychain＋Native HTTP Bridge方式 |
| AUTH-IOS-04 | [HIRANO-392](https://linear.app/dooochi/issue/HIRANO-392/auth-ios-04-keychain短命token方式を検証する) | HIRANO-373 | Keychain＋短命Token方式 |
| ADR-01 | [HIRANO-393](https://linear.app/dooochi/issue/HIRANO-393/adr-01-ios認証方式を決定して記録する) | HIRANO-373 | iOS認証方式の決定 |

## Added sub-issues

初期移行後に必要性が確定したIssueは、初期15件と区別して追加する。

| Key | Linear | Parent | 内容 |
|---|---|---|---|
| SETUP-06 | [HIRANO-394](https://linear.app/dooochi/issue/HIRANO-394/setup-06-リポジトリ内からlinearを安全に操作できるようにする) | HIRANO-372 | リポジトリ内からの安全なLinear操作 |

## Dependency overview

Linearの `blocks` 関係で次を登録しています。

- 親Issue: EPIC-00 → EPIC-01 → EPIC-02 → EPIC-04 → EPIC-03。EPIC-05はEPIC-02後、EPIC-06はEPIC-00・01後、EPIC-07はEPIC-01〜06後。
- 開発基盤: SETUP-01 → SETUP-02 → SETUP-03 → SETUP-05。SETUP-04はSETUP-02後。SETUP-06はSETUP-01後。
- Web認証: SETUP-02 → DB-01 → AUTH-01 → AUTH-02 → AUTH-03 → AUTH-04。AUTH-03はSETUP-05にも依存。
- iOS認証: SETUP-03 → AUTH-IOS-01。AUTH-IOS-02〜04はAUTH-IOS-01とAUTH-01の後に比較し、3方式の結果がADR-01をブロックする。

## Scope guard

Phase 0で実測証跡が揃うまでは、Core 6全体、全21 AI App、Push通知、決済、園内チャット、本格的音声処理、本番App Store審査提出へ広げません。園マニュアルAI（RAG）は先に作り始めてよいですが、Phase 0の合格（G1）とT-RAG-01の合格まで園に開きません（REQ-LATER-01、2026-12-29 本人決定）。Q67、Dify資産未取得、未実施のPoCは未解決のまま明示します。
