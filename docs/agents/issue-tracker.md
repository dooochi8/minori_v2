# Issue tracker: Linear

このリポジトリの実装イシューは Linear にある。ワークスペース `dooochi`、チーム `hirano`（キー `HIRANO`）、プロジェクト [minori_v2](https://linear.app/dooochi/project/minori-v2-30a272d6c662)。手順と状態の意味は [Linearで実装イシューを扱う](../linear.md) が正本で、ここは engineering スキル向けの読み替えだけを書く。

## 使う道具

- 読み書きは Linear MCP（`list_issues`、`get_issue`、`save_issue`、`list_comments`、`save_comment` など）を使う。`gh issue` や独自の API ラッパは使わない。
- 新規の実装 GitHub Issue は作らない。既存の GitHub Issue は移さず、消さず、close しない。

## When a skill says "publish to the issue tracker"

1. チーム `hirano`・プロジェクト `minori_v2` で同じ成果の既存イシューを探す。あれば新規に作らず、そのイシューへ追記する。
2. なければ `save_issue` で team `hirano`、project `minori_v2` を指定して作る。本文に目的、範囲、完了条件、関連要件ID、Test ID、依存を書く。
3. spec は親イシュー、実装チケットは子イシュー（`parentId`）として1チケット1イシューにする。依存は blocked by の関係で表す。
4. 作成後、ID・URL・本文を読み戻す。

## When a skill says "fetch the relevant ticket"

`HIRANO-123` の形の ID で `get_issue` を呼び、議論は `list_comments` で読む。

## Triage state

トリアージの役割は Linear のラベルで表す。ラベル名は [triage-labels.md](triage-labels.md) の対応表に従う。進捗の状態（Todo、In Progress など）とは別物として扱い、状態の意味は [linear.md](../linear.md#状態) に従う。

## Wayfinding operations

`/wayfinder` が使う。

- **Map**: 親イシューの本文（Notes / Decisions-so-far / Fog）。
- **Child ticket**: 親イシューの子イシュー。問いを本文に書き、種類（`research`/`prototype`/`grilling`/`task`）をラベルか本文の `Type:` 行で示す。
- **Blocking**: Linear の blocked by 関係。ブロック元がすべて Done になったら unblocked。
- **Frontier**: 子イシューのうち、未完了・unblocked・未アサインのもの。番号の小さいものから取る。
- **Claim**: 着手前に自分をアサインし、状態を In Progress にする。
- **Resolve**: 答えをコメントに残し、親イシュー本文の Decisions-so-far に要点とリンクを追記する。Done にするのは完了条件を満たしたときだけ。
