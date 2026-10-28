# Linear運用の退役

2026-10-28 JSTから開発Issueの正本はGitHubへ移行した。[現行GitHub手順](github.md) と [github-workflow](../.agents/skills/github-workflow/SKILL.md) を使う。移行管理は [#207](https://github.com/dooochi8/minori_v2/issues/207)。旧IDの移行先は [対応表](github-issue-map.json) を参照する。

`./scripts/linear` は認証・通信前に終了64で拒否する。APIキーの登録・旧ツールの実行・直接Linear API/MCPへの迂回は行わない。過去の要件・検証証跡・vendor原文のLinear表記は履歴として残す。
