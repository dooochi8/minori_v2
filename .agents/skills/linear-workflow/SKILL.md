---
name: linear-workflow
description: minori_v2のLinear Issueを既存CLIで取得・作成・更新し、実装や検証結果を結びたい時に使う。
---

# Linear開発運用

まずリポジトリルートの `AGENTS.md` と `docs/linear.md` を読み、`./scripts/linear doctor` で接続を確認する。接続先はTeam `hirano` / Project `minori_v2` に固定されている。既存のCLI・認証方式を使い、接続先の作り直しや別プロジェクト設定の流用はしない。

## 作業の流れ

1. `./scripts/linear list --limit 100` で同じ成果の既存Issueを確認し、存在すれば `./scripts/linear get --id ID` で読む。取得漏れを不在扱いしない。
2. 実装・修正の依頼でなければ、読み取りだけで終える。
3. 既存Issueがなければ、目的・対象範囲・完了条件・要件ID/試験ID・参照/依存を本文にする。`templates/linear-issue.md` を使える。
4. `./scripts/linear create --title "成果" --description "本文" --state "In Progress"` で起票し、読み戻されたID・Project・内容を確認する。親や依存は本文に記載し、関係設定が必要な場合は対応操作を確認する。未提供の引数や直接APIでスコープガードを迂回しない。
5. 既存Issueは `./scripts/linear update --id ID --state "In Progress"` で着手状態へ更新し、`codex/<Issue-ID>-<内容>` のブランチで実装と検証を行う。進行件数の固定上限は設けない。
6. `./scripts/linear comment --issue-id ID --body "変更・検証・未確認事項・成果物URL"` に結果を記録する。
7. 必要な検証が完了したら `./scripts/linear update --id ID --state "Done"`、人の受入確認が必要なら `In Review` へ更新し、`./scripts/linear get --id ID` で読み戻す。PRがマージされただけでは完了と判定しない。

状態名と実引数は `docs/linear.md` と取得結果に合わせる。`doctor` は接続検査であり状態一覧は返さない。用意されていないラベルや状態を勝手に作らない。GUIや外部サービスの変更も、URL・ID・件数・内容を再取得して照合する。

## 境界

- 操作入口は `./scripts/linear`。設定外のTeam/Projectへ書き込まない。
- IssueをAPI・CLI・MCP等の自動化経由で削除しない。取りやめは `./scripts/linear cancel --id ID --reason "理由"`、重複は重複先をコメントして `update --id ID --state "Duplicate"` で履歴を残す。完全削除はユーザー本人のLinear UI操作に限る。
- 認証情報をIssue・文書・Gitへ保存しない。
- 通信失敗や読み戻し失敗の後は重複・現在値を確認してから再試行する。
- Notionの日常業務は移行しない。仕様はリポジトリのdocs、コード・レビューはGit/GitHubで管理する。
- 通常の実装手順を細切れに起票しない。機能・成果単位を基本に、担当・依存・検証・再開の単位が違う時だけSub-issueへ分ける。
