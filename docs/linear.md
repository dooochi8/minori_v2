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

Teamは `hirano`（key は `HIRANO`）、Projectは `minori_v2` に固定する。Workspace の urlKey は `dooochi`、Project の URL は `https://linear.app/dooochi/project/minori-v2-30a272d6c662` である。`--team` と `--project` は受け付けない。`create`、`update`、`comment`、`cancel` は書き込む前に、この urlKey と Project URL から解決した Project ID を要求する。既存 Issue は `project.id` がその ID と一致しない場合も拒否する。名前が同じだけの別 Workspace や別 Project には書かない。`list` も解決した Project ID で絞る。削除コマンドは提供せず、`delete`、`remove`、`purge` は終了コード 64 で拒否する。API経路は GraphQL の delete、trash、archive を送らない。各 GraphQL 呼び出しの curl には `--max-time 30` を付ける。`comment` と `cancel` はコメント作成後にそのコメントを読み戻し、Issue ID と本文が一致してから成功にする。

## 認証

`LINEAR_API_KEY` が非空のとき、`./scripts/linear` は [LinearのGraphQL API](https://linear.app/developers/graphql) の `https://api.linear.app/graphql` へ POST する。Authorization ヘッダの値はキーそのもので、`Bearer` は付けない。Personal API key の手順は同ページの記載に合わせている。キーに空白や改行が含まれる、または使える文字以外が含まれる場合は、値を表示せず失敗する。この経路は `~/.linear_token` を読まない。トークンファイルは作らない。

`LINEAR_API_KEY` が未設定または空のときは、従来のローカル command を使う。ディレクトリは `MINORI_LINEAR_TOOLS` で、既定値は所有者Macの iCloud 上の `linear-*.sh` である。この経路だけ `MINORI_LINEAR_DRY_RUN=1` で通信せず引数を表示する。APIキーが設定されている状態で dry-run を指定すると失敗し、通信しない。

```bash
MINORI_LINEAR_TOOLS=/path/to/linear-tools ./scripts/linear doctor
```

ローカル command が自分の環境で `LINEAR_API_KEY` や `~/.linear_token` を読む場合、シェルに `LINEAR_API_KEY` があると入口はローカル command を呼ばず GraphQL を使う。Macで従来の script を使うときは、この変数を置かない。

キーの値は標準出力、標準エラー、リポジトリへ出さない。

### Cursorのクラウド環境でキーを渡す

Cloud Agents の secret は、エージェントの環境変数として届く。手順の出典は Cursor の [Cloud Environment Setup](https://cursor.com/docs/cloud-agent/setup) と [Secrets & Network](https://cursor.com/docs/cloud-agent/security-network) で、どちらもこの変更の作業中に本文を確認した。

cursor.com の Secrets に名前 `LINEAR_API_KEY` を追加する。Setup の文書は、Secrets tab で管理した値が cloud agent の環境変数になると書いている。種類は Runtime Secret にする。同じ文書では、Runtime Secret は環境変数として読み込まれ、transcript、tool出力、commit では `[REDACTED]` に置き換わると書いている。Environment Variable 型も環境変数にはなるが、値をエージェントが見られる。APIキーには使わない。Build Secret は Docker build の間だけで、実行中のエージェントの環境変数にはならない。

環境に紐づく secret は、その environment の agent にだけ入る。このリポジトリに `.cursor/environment.json` は無い。この作業の `environment-info` では `environmentJsonPath` が null で、個人の保存済み environment だった。その画面は [35262770-bf9e-11f1-bb68-864e54d14197](https://cursor.com/dashboard/cloud-agents/environments/e/35262770-bf9e-11f1-bb68-864e54d14197) である。ダッシュボードのボタンを押す操作自体は、この作業では確認していない。

別のトークンファイルは置かない。届いた `LINEAR_API_KEY` を `./scripts/linear` が読む。

## API経路の引数

共通して `--team` と `--project` は拒否する。

| command | 引数 |
|---|---|
| `list` | `--state`、`--limit`。`--limit` の既定は 50、最大は 250。50件ずつ取得する |
| `get` | `--id HIRANO-数字` |
| `create` | `--title` が必須。`--state`、`--priority`、`--description`、`--assignee` は任意 |
| `update` | `--id` が必須。`--state`、`--title`、`--description`、`--priority`、`--assignee` のいずれかが必須 |
| `comment` | `--issue-id` と `--body` |
| `cancel` | `--id` と `--reason`。理由をコメントとして残してから状態を `Canceled` にする |
| `doctor` | 引数なし。Team、Project、状態名の解決と、Issueを1件まで取得する |

`--priority` は 0 から 4 の整数である。Linearの schema では 0 が No priority、1 が Urgent、2 が High、3 が Medium、4 が Low である。`--assignee me` は viewer を使う。`@` を含む値は email の完全一致、それ以外は name の完全一致で、候補が1人のときだけ使う。`--state` は Team `HIRANO` の workflow state の名前と完全一致する必要がある。このリポジトリの状態名は `Inbox`、`Todo`、`In Progress`、`In Review`、`Done`、`Canceled`、`Duplicate` である。一致する状態が一つに定まらない場合は失敗し、新しい状態は作らない。

`create` は同じ呼び出しの再実行で別のIssueを作ることがある。失敗したあとは `list` か `get` で現在のIssueを見てから再実行する。`cancel` を繰り返すと、理由のコメントがもう一つ付く。

## API経路の結果

`list` は `issues` と `hasNextPage` を返す。各Issueは `id`、`title`、`state`、`project`、`teamKey`、`url`、`priority` を持つ。`id` は `HIRANO-123` の形式で、`project` は `minori_v2`、`teamKey` は `HIRANO` である。

`get`、`create`、`update`、`cancel` は同じIssueの形に `uuid`、`description`、`assignee`、`readBack` を足して返す。`readBack` には `id`、`project`、`state`、`teamKey` がある。`comment` は `ok`、`id`、`project`、`projectId`、`commentId`、`body` を返す。`body` は読み戻した本文と一致した値である。

`doctor` は `ok`、`team`、`project`、`tools`、`visibleIssues`、`deleteCommand`、`transport` を返す。API経路では `tools` と `transport` が `graphql`、`deleteCommand` が false である。ローカル経路の `tools` は command ディレクトリのままである。

接続確認は `doctor`、ローカル経路の引数と削除拒否は `./scripts/test-linear-cli.sh`、API経路のネットワーク無しの確認は `./scripts/test-linear-api.sh` で行う。
