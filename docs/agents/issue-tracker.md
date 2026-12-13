# Issue tracker: Linear

このリポジトリの実装イシューは Linear にある。ワークスペース `dooochi`、チーム `hirano`（キー `HIRANO`）、プロジェクト [minori_v2](https://linear.app/dooochi/project/minori-v2-30a272d6c662)。手順と状態の意味は [Linearで実装イシューを扱う](../linear.md) が正本で、ここは engineering スキル向けの読み替えだけを書く。

**PRs as a request surface: no.**

## 使う道具

- 読み書きは Linear MCP（`list_issues`、`get_issue`、`save_issue`、`list_comments`、`save_comment` など）を使う。イシューの操作に `gh issue` や独自の API ラッパは使わない（PR の操作は [GitHub手順](../github.md)）。
- 新規の実装 GitHub Issue は作らない。既存の GitHub Issue は移さず、消さず、close しない。

## When a skill says "publish to the issue tracker"

1. チーム `hirano`・プロジェクト `minori_v2` で同じ成果の既存イシューを探す。あれば新規に作らず、そのイシューへ追記する。
2. なければ `save_issue` で team `hirano`、project `minori_v2` を指定して作る。本文に目的、範囲、完了条件、依存を書く。実装チケットには関連要件IDと Test ID も書き、該当が無ければ「なし」と書く。
3. spec は親イシュー、実装チケットは子イシュー（`parentId`）にして、1チケット1イシューにする。依存は Linear の blocked by 関係で表す。
4. 作成後、ID・URL・本文を読み戻す。

## When a skill says "fetch the relevant ticket"

`HIRANO-123` の形の ID で `get_issue` を呼び、議論は `list_comments` で読む。

## Triage state

トリアージの役割は Linear のラベルで表す。ラベル名と、まだ無いラベルの扱いは [triage-labels.md](triage-labels.md) に従う。

## When a skill says "close"

Linear のイシューは削除しない。スキルの close は次のように読み替える。

- **決めるためのチケット**（wayfinder の research / prototype / grilling、答えを出すだけのもの）：答えをコメントに残したら完了条件を満たしたとみなし、Done にする。
- **範囲外・wontfix**：理由をコメントに残し、Canceled にする。
- **実装チケット**：PR のマージで閉じる。PR がイシューの完了条件をすべて満たすときだけ PR タイトルに `(HIRANO-123)` を書く（マージで自動的に Done）。PR の外に完了条件が残るときは、本文に `Part of HIRANO-123` と書き、状態は変えない。詳しくは [linear.md](../linear.md#状態)。

## Wayfinding operations

`/mattpocock-skills:wayfinder` が使う。

- **Map**：`wayfinder:map` ラベルの付いた親イシュー。本文に Notes / Decisions-so-far / Fog を書く。
- **Child ticket**：地図の子イシュー。問いを本文に書き、種類は `wayfinder:research` / `wayfinder:prototype` / `wayfinder:grilling` / `wayfinder:task` のラベルだけで表す。ラベルがまだ無いときは [triage-labels.md](triage-labels.md) の注意に従う。
- **Blocking**：Linear の blocked by 関係。ブロック元がすべて Done か Canceled なら unblocked。
- **Frontier**：子イシューのうち、状態が Done / Canceled / Duplicate 以外で、unblocked で、未アサインのもの。地図に並べた順に取る。
- **Claim**：着手前に自分をアサインし、状態を In Progress にする。
- **Resolve**：答えをコメントに残して Done にし、地図の Decisions-so-far に要点とリンクを追記する。
- **Research の記録**：`research/<name>` ブランチは作らず、push もしない。調べた結果はチケットのコメントに残す。
