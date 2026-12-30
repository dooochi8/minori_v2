---
name: github-workflow
description: minori_v2のPR・CI・レビュー（Thermosを含む）・マージをGitHubで扱う時に使う。実装イシューの起票と進捗はLinear（docs/linear.md）。
---

# GitHubのPR・CI・レビュー・マージ

最初に [リポジトリ規約](../../../AGENTS.md) と [GitHub手順](../../../docs/github.md) を読む。実装イシューの正本は [Linear手順](../../../docs/linear.md)。ワークスペース `dooochi`、チーム `hirano`、プロジェクト [minori_v2](https://linear.app/dooochi/project/minori-v2-30a272d6c662)。PR、CI、レビュー（Thermos を含む）、マージは GitHub `dooochi8/minori_v2`。共有 GitHub Project #3 は実装進捗の正本にしない。新規の実装 GitHub Issue は作らない。GitHub Pro を維持する。Actions は larger runners を使わない（理由は [GitHub手順のCI](../../../docs/github.md#ci)）。追加予算は0とする。

既存認証の native `gh` を使い、PRの全コマンドに `--repo dooochi8/minori_v2` を明示する。本文は `--body-file`。新しいwrapper/API、tokenの追加scope、Actionsや有料アプリによる同期は導入しない。

1. 実装イシューは Linear で同じ成果を確認する。説明・相談・読み取りだけのレビューでは自動起票しない。起票、状態更新、結果記録は `docs/linear.md`。
2. コードやスキルを変更して成果を提示する時、`codex/issue-N-short-slug` のブランチまたは独立worktreeから PR を作る。本文に対応する Linear イシュー ID（例 `HIRANO-123`）、目的、変更、検証、画面変更、残課題を書く。
3. `gh pr create --repo dooochi8/minori_v2 --title "成果" --body-file /tmp/minori-pr.md` で作成し、返った番号を `gh pr view N --repo dooochi8/minori_v2 --comments` で読み戻す。
4. 既存の GitHub Issue に触れる PR は、受入完了まで `Refs #N` とする。`Closes` / `Fixes` / `Resolves` は使わない。PR のマージで既存 GitHub Issue を close しない。Linear は、タイトルにイシュー ID がある PR のマージで自動的に Done になる。PR の外に完了条件が残るときは、タイトルに ID を入れず（ブランチ名は `codex/issue-123-…` のままでよい。Linear が結び付ける `hirano-123` の形はブランチ名に入れない）、本文に `Part of HIRANO-123` と書く。既存のmerge・deploy・実費利用の承認条件は変更しない。マージの条件は [GitHub手順のマージ](../../../docs/github.md#マージ)。
5. CIの結果は GitHub Actions を見る。Actions が実行されていないとき、手元の検査を Actions の成功として扱わない。マージの判定は最新コミットの `CI result` で行う。CI は PR の毎回の push（Draft 中を含む）で全部のジョブを回す。main への push では、同じ内容を試した PR の CI の結果を使い回すことがある。詳しくは [GitHub手順のCI](../../../docs/github.md#ci)。
6. PR は Draft で出し、Draft のまま、thermos の自己レビューと、Agent ツールで `model` に `opus` を指定したサブエージェント（Opus 5.5）のレビューを行う。手順は [GitHub手順のレビュー](../../../docs/github.md#レビュー)。Codex のレビューは解約で終わったので待たない。指摘は Low・Nit も含めて根拠と照合し、採用したものは同じ PR で直し、採らないものは理由を残す。PR に付いた Thermos 等のレビュー指摘も同じ扱いで確認する。認証・認可・外部入力・秘密情報・決済の変更は `security-review` も行う。直した指摘は同じ PR で [指摘の台帳](../../../docs/harness/mistakes.md) に1行足し、PR 本文の Changes の台帳の行にその分類キーを書く。同じ分類キーが2回目（別の PR を含む）なら、直すだけで終えず `mistake-to-rule` で型・lint・harness のルールにする（台帳の検査が、2回目を `記録` のまま残すと失敗させる）。
7. 変更・検証・未達・成果物は Linear イシューに記録して読み戻す。PRにも検証結果を残す。

書込の結果が不明なら、現在の PR または Linear イシューを先に取得し、反映済みかを確かめる。盲目的に再試行しない。

既存の GitHub Issue を API・CLI・MCP等の自動化経由で削除しない。追跡先の変更を理由に close しない。本人が既存 Issue の取りやめを明示したときだけ、理由または重複先の完全URLをコメントして読み戻し、`gh issue close N --repo dooochi8/minori_v2 --reason "not planned"` のあと再取得する。完全削除はユーザー本人のUI操作に限る。

旧 `scripts/linear` は認証・通信前に非ゼロで終了する退役入口であり、復活させない。実装イシューの読み書きは Linear MCP または Linear 公式の手順を使う。上流資料の Linear 例は GitHub Issue へ読み替えず、`docs/linear.md` に従う。

## minori_v2 で繰り返したミス

週次の振り返りで、2回以上出たミスから選んだ。検査が入ったら、検査が止める範囲の文だけを消し、検査が見ない範囲は残す（[台帳の決まり](../../../docs/harness/mistakes.md#スキルに書くとき)）。

- **PR 本文の数字は手で書かず、最後のコミットで取り直して貼る。** テスト件数と検査の結果は、最後のコミットで実行した `pnpm verify` のログから取る。画面を動かす PR は、最後のコミットで取り直した run で `pnpm drive report --verify-log <ログ> --verify-exit <終了コード>` を使う。どちらにも出ない数（ファイル数、シナリオ本数、所要時間）は、数えたコマンドの出力を貼る。レビュー対応で push したら、検証の節も取り直す。根拠 #366・#383・#402・#403・#405・#413・#429: 本文の数字が古い・違う・欄が空のまま出し、7本の PR で指摘された。
