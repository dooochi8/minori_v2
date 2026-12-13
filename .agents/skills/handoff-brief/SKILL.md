---
name: handoff-brief
description: 別のクラウドセッションへ minori_v2 の実装イシューを渡す最初の依頼文を、必要な条件を漏らさずに作る。create_session や send_message で作業を渡す前、並列運用でイシューを割り当てる前に使う。
---

# 別セッションへの依頼文を作る

依頼文は手で書かない。項目を JSON に書き、`scripts/handoff-brief.mjs` で検査して出力する。後から指示を足すと、届くのが遅れて、PR の分け方の食い違いや許可待ちが起きる（2026-11-15 の実例）。

1. 渡すイシューを Linear で読み、本文に「変更予定パス」があることを確かめる。
2. [example.json](example.json) を手元の作業ディレクトリに写し、項目を埋める。
3. `node scripts/handoff-brief.mjs <JSON>` を実行する。
   - 終了コード 1 なら、欠けた項目や矛盾が `✖` で出る。直して、もう一度実行する。
   - 終了コード 0 なら、標準出力が依頼文になる。手で書き足さず、そのまま `create_session` の prompt に渡す。
4. 起動したら、セッション ID と依頼の要点を Linear のイシューに記録する。

## 項目

| 項目 | 書くこと |
|---|---|
| `repo`、`issue`、`slug` | `dooochi8/minori_v2`、`HIRANO-123`、ブランチ名の後半。ブランチは `codex/issue-123-<slug>` になる |
| `title`、`goal` | イシューの題と、目的を1〜3文 |
| `paths` | 変更予定パス（glob 可）。直列にするパスを含むなら `serial: true` も書く |
| `parallelWith` | 同時に進めるイシューと、その変更予定パス。相手が複数なら配列で書く。どれかと重なれば `✖` で止まる |
| `pr` | `{"strategy":"single"}`、または `{"strategy":"stacked","base":"<下のブランチ>"}` |
| `completion` | PR で完了条件をすべて満たすなら `complete`（タイトルに ID）。残るなら `partial` と `remaining`（本文に `Part of`） |
| `runtimeEvidence` | 実際に動かして示すこと。画面の変更がないなら、その旨と代わりの確かめ方 |
| `undraft` | マージの条件を満たしたら、Draft を外して squash マージしてよいか。`false` なら Draft のまま残し、マージしない。所有者の確認を待つイシューと、ファジングの修正 PR（[fuzzing.md](../../../docs/harness/fuzzing.md)）は `false` |
| `approvedAt` | 所有者がこの依頼を許可した日（JST）。依頼ごとの許可がない定期の依頼は、運用を決めた日（2026-12-12） |
| `ownerDecisions` | 転送する所有者の判断。「所有者本人の回答」として出力される |
| `notes` | イシュー固有の注意（任意） |

マージの条件は [GitHub手順の「マージ」](../../../docs/github.md#マージ) で決まっていて、依頼ごとには変えられない（`merge` や `autoMerge` を書くと `✖`）。`undraft: true` の依頼文には、その条件と、満たしたら Draft を外して squash マージしてよいことが入る。`undraft: false` の依頼文には、Draft を外さずマージしないことが入る。どちらにも、Draft のままレビューを行うこと、判断が要るときは論点と選択肢を親セッションへ知らせて止まること、PR を作ったらすぐ見張ること、親セッションへ時刻を知らせることが必ず入る。

出力の形は `tests/handoff-brief.test.mjs` が固定している。依頼に入れる項目を変えるときは、スクリプトと試験を一緒に変える。手順の背景は [並列の運用](../../../docs/harness/parallel-sessions.md)。
