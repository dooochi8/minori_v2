---
name: poteto-mode
description: 複数のPRにまたがる移行、無人の長時間作業、原因の見立てが2回外れた不具合で、pstackのplaybookを選んで調査から実行検証まで進める。通常の機能追加・バグ修正・文書の直しでは使わない。
---

# pstack開発モード

使う場面は [AGENTS.md](../../../AGENTS.md) の「進め方」が決める。それ以外の開発は [依頼の共通手順](../../../docs/harness/request-procedure.md) で直接進める。ユーザーが `/poteto-mode` と書いた時は、その指定に従う。

依頼に合うplaybookを選び、調査・設計・担当分離・実装・レビュー・実行検証を進める。必要なスキルと工程を主担当が選び、成果と証拠を確認して完了を判断する。

1. [実行対応](references/runtime.md) を読む。このセッションで読んでいれば再読不要。対象リポジトリのAGENTS.mdと、存在する場合だけルートの `.pstack-models.md` を確認する。
2. [上流のモード定義](UPSTREAM-SKILL.md) を読み、依頼に合うplaybookを選ぶ。大きな移行はfigure-it-out、継続した複数PRの運用はautopilot-stack等の条件を確認する。エージェントを起動する時は [worker.md](worker.md) の指示を依頼文の先頭に置く。
3. 選んだ `playbooks/<name>.md` だけを読み、工程をタスクリストへ写す。`figure-it-out` はplaybookファイルではなく [専用スキル](../figure-it-out/SKILL.md) が固有の工程を設計する。適用しない工程も理由を残す。原文のツール・モデル・プラグイン前提は実行対応へ読み替える。
4. 必要になったスキルの日本語入口を読み、参照と原則は該当するものだけ読む。上位指示が許可する環境で調査・設計・実装・レビューを分担する。
5. 受入条件を実物で検証し、差分と担当の成果を主担当が確認する。実装イシューは Linear、PRは GitHub に検証証拠を残し、未検証を残して報告する。手順は `docs/linear.md` と `github-workflow`。

相談やレビューのみの依頼では読み取りを守る。ユーザーの停止・確認条件を引き継ぐ。独立レビューや複数モデル比較を実施できない場合は、その限界を報告する。

採用範囲と更新はリポジトリルートの `docs/pstack-adoption.md`。 / [上流記録](UPSTREAM.md)
