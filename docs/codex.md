# Codex（退役済み）

minori_v2 の開発で Codex（GPT-6 Astra）は使っていない。2026-12-02 に解約し、2026-12-13 に本人がこの方針を確認した。現在の開発は Claude Code で行い、入口は [poteto-mode](../.agents/skills/poteto-mode/SKILL.md)、手順は [スキルの組み合わせ](workflows.md) を読む。

HIRANO-685 で、Codex 用のプロジェクト設定 `.codex/config.toml`（`gpt-6-astra` / `xhigh`）と、CLI・アプリでのモデルと推論量の選び方を削除した。以前の内容は Git の履歴にある。

このファイルにあった「長い作業の再開」は、Codex に依存しない手順なので [workflows.md の長い作業の再開](workflows.md#長い作業の再開) へ移した。

ブランチ名の `codex/issue-N-slug` は形式の名前として残っている。Codex を使う意味ではない。過去の検証記録やレビュー記録にある Codex の記述は、当時の事実として残す。
