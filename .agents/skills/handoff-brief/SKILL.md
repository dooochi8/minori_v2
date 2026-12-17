---
name: handoff-brief
description: 別のクラウドセッションへ minori_v2 の実装イシューを渡す依頼文を、所有者の基本指示と依頼の共通手順の数行の形で検査して作る。create_session や send_message で作業を渡す前、並列運用でイシューを割り当てる前、作業中のセッションへ途中の連絡を送る前に使う。
---

# 別セッションへの依頼文を作る

依頼の手順の正本は [依頼の共通手順](../../../docs/harness/request-procedure.md)。依頼文は、所有者の基本指示（その文書の「基本指示」の原文）に続けて、そこにある数行（`HIRANO-N タイトル`、`Linear:`、`予約番号:`、`この件だけの注意:`）を書くだけで、残りの手順は受け取ったセッションがその文書から読む。このスキルは、その数行を `scripts/handoff-brief.mjs` で検査してから出力する。後から指示を足すと、届くのが遅れて、PR の分け方の食い違いや許可待ちが起きる（2026-11-15 の実例）。

1. 渡すイシューを Linear で読み、本文に「変更予定パス」があることを確かめる。
2. [example.json](example.json) を手元の作業ディレクトリに写し、項目を埋める。
3. `node scripts/handoff-brief.mjs <JSON>` を実行する。
   - 終了コード 1 なら、欠けた項目や矛盾が `✖` で出る。直して、もう一度実行する。
   - 終了コード 0 なら、標準出力が依頼文になる。手で書き足さず、そのまま `create_session` の prompt に渡す。
4. 起動したら、セッション ID と依頼の要点を Linear のイシューに記録する。
5. 同じセッションへ途中で連絡するときも、文の冒頭に基本指示（リポジトリのルートで `node -e 'import("./scripts/handoff-brief.mjs").then((m) => console.log(m.baseInstruction()))'` で出る）をそのまま入れる。

## 項目

| 項目 | 書くこと |
|---|---|
| `issue`、`title` | `HIRANO-123` とイシューの題。基本指示のあとの `HIRANO-123 題` の行と `Linear:` の URL になる |
| `reservation` | 予約番号。migration・契約変更の番号、なければ `なし` |
| `paths` | 変更予定パス（glob 可）。直列にするパスを含むなら `serial: true` も書く。照合にだけ使い、依頼文には出さない（受け取ったセッションは Linear の本文から読む） |
| `parallelWith` | 同時に進めるイシューと、その変更予定パス。相手が複数なら配列で書く。どれかと重なれば `✖` で止まる |
| `pr` | 積み重ねるときだけ `{"strategy":"stacked","base":"<下のブランチ>"}`。1イシュー1PR なら書かない |
| `completion`、`remaining` | PR の外に完了条件が残るときだけ `partial` と、残る条件 |
| `undraft` | マージの条件を満たしたら、Draft を外して squash マージしてよいか。`false` なら Draft のまま残し、マージしない。所有者の確認を待つイシュー、新しいルールや仕様を足すイシュー、ファジングの修正 PR（[fuzzing.md](../../../docs/harness/fuzzing.md)）は `false` |
| `ownerDecisions` | 転送する所有者の判断。「所有者本人の回答」として出力される |
| `notes` | そのほかイシュー固有の注意（任意） |

`serial`・`parallelWith`・`pr`・`completion`・`undraft: false`・`ownerDecisions`・`notes` は「この件だけの注意」の行になる。`parallelWith` があると、予定外のパスの前で止まることと、親セッションへ時刻を知らせることも入る。`undraft: true` は何も出さない。何もなければ `- なし`。`title`・`reservation`・`remaining` は改行を含めない。マージの条件は [GitHub手順の「マージ」](../../../docs/github.md#マージ) で決まっていて、依頼ごとには変えられない（`merge` や `autoMerge` を書くと `✖`）。

出力の形は `tests/handoff-brief.test.mjs` が固定している。依頼の数行の形を変えるときは、先に [依頼の共通手順](../../../docs/harness/request-procedure.md) を変え、スクリプトと試験を合わせる。並列の運用は [並列の運用](../../../docs/harness/parallel-sessions.md)。
