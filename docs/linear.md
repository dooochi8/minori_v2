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

## Phase 0 mapping

取り込み元の要件書にあるGitHub管理用語は、現在の運用では次のように読み替える。

| 要件書の表現 | Linearでの表現 |
|---|---|
| Milestone | Project Milestone `Phase 0 - Technical Validation` |
| Epic Issue | 親Issue |
| 子Issue | Sub-issue |
| 依存Issue | `blocks` / blocked relation |
| GitHub Issueの参照 | Linear IssueのURL・ID |

GitHub Issuesは無効のまま維持する。Phase 0の親Issue 8件と最初のSub-issue 15件を初期Backlogとし、それ以降はPoC結果に応じて追加する。同時進行数の固定上限は設けない。

実際のLinear IDとの対応は [`phase0-backlog.md`](./phase0-backlog.md) を参照する。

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
関連要件ID：
Test ID：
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

## Repository command

`minori_v2` のルートから、Projectスコープを固定した入口を利用する。

```bash
./scripts/linear doctor
./scripts/linear list --state Todo --limit 50
./scripts/linear get --id HIRANO-123
./scripts/linear create --title "機能名" --state "In Progress" --priority 2 --description "Issue本文" --assignee me
./scripts/linear update --id HIRANO-123 --state "In Review"
./scripts/linear comment --issue-id HIRANO-123 --body "変更内容と検証結果"
./scripts/linear cancel --id HIRANO-123 --reason "取りやめ理由"
```

Teamは `hirano`、Projectは `minori_v2` に固定する。`get`・`update`・`comment`・`cancel` は操作前にIssueのProjectを取得し、対象外なら拒否する。削除コマンドは提供せず、`delete`・`remove`・`purge` も明示的に拒否する。

認証情報はリポジトリへ保存しない。現在のMacでは既存の安全なLinear command群を利用し、`LINEAR_API_KEY` またはユーザー領域の `~/.linear_token` を参照する。別環境では、互換command群のディレクトリを `MINORI_LINEAR_TOOLS` で指定する。

```bash
MINORI_LINEAR_TOOLS=/path/to/linear-tools ./scripts/linear doctor
```

接続確認は `doctor`、commandの引数・削除拒否の回帰確認は `./scripts/test-linear-cli.sh` で行う。Tokenの値を出力したり、Issue本文・ログへ複製したりしない。
