# Linear workflow

## Configuration

- Workspace: `dooochi`
- Team: `hirano`（key: `HIRANO`）
- Project: [`minori_v2`](https://linear.app/dooochi/project/minori-v2-30a272d6c662)
- Status: `Inbox` / `Todo` / `In Progress` / `In Review` / `Done` / `Canceled` / `Duplicate`
- Label: `Feature` / `Bug` / `Improvement`

構成は固定値と決めつけず、操作前に現在値を確認する。Issue一覧を横断取得する場合は、未アサインIssueを落とさないよう `assignee` で絞らない。

## Issue unit

Issueは機能・成果単位にする。実装手順はIssue本文のチェックリストへ置き、担当、依存関係、検証、再開の単位が分かれる場合だけSub-issueへ分ける。GUIや外部サービスを含みGitだけでは追跡できないシステム改善も、状態と検証証跡をLinearで管理する。

## Issue template

```markdown
## 目的
誰の何をどう改善するか／開発後にできること

## 対象と範囲
対象URL・ID・リポジトリ
今回実施すること／含めないこと

## 完了条件
- [ ] 観察・検証できる条件
- [ ] 成果物を保存し、変更先を再取得して確認する

## 参照・依存
仕様、元タスク、関連Issue、先行作業

## 結果
変更内容：
検証内容と結果：
未解決事項・次の行動：
成果物：
```

## Safety

- IssueをAPI・CLI・スクリプト・MCP等の自動化経由で削除しない。
- 不要なIssueは理由を記録して `Canceled`、重複は重複先を記録して `Duplicate` にする。
- 完全削除が必要な場合は、ユーザー本人がLinear UIで対象を確認して行う。
- 秘密情報をIssue本文・コメント・添付へ複製しない。
- 書込前に対象IDと現在値、書込後に同じIDの状態と内容を確認する。
- API失敗や結果未確認を成功として扱わず、再試行前に現在値と重複を確認する。

## Local command path

このMacではLife Vaultの安全なLinearコマンドを利用できる。

```bash
LINEAR_TOOLS="/Users/norihitohirano/Library/Mobile Documents/iCloud~md~obsidian/Documents/life/.scripts/linear"

"$LINEAR_TOOLS/linear-list.sh" --team hirano --project minori_v2 --limit 50
"$LINEAR_TOOLS/linear-get.sh" --id HIRANO-123
"$LINEAR_TOOLS/linear-create.sh" --title "機能名" --team hirano --project minori_v2 --state "In Progress" --label Feature --description "Issue本文"
"$LINEAR_TOOLS/linear-update.sh" --id HIRANO-123 --state "In Review"
"$LINEAR_TOOLS/linear-comment.sh" --issue-id HIRANO-123 --body "変更内容と検証結果"
"$LINEAR_TOOLS/linear-cancel.sh" --id HIRANO-123 --reason "取りやめ理由"
```

削除コマンドは提供しない。
