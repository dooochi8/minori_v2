# minori_v2

`minori_v2` の開発リポジトリです。プロダクト要件は v0.6 を基準点とし、技術スタックは Phase 0 の検証に合格した場合だけ正式採用します。

## Management

- Development tracking: [Linear Project `minori_v2`](https://linear.app/dooochi/project/minori-v2-30a272d6c662)
- Source and review: [GitHub `dooochi8/minori_v2`](https://github.com/dooochi8/minori_v2)
- Specifications and decisions: [`docs/`](./docs/)

開発・システム改善はLinear Issueを入口にし、コード変更はGitHubのブランチとPRへ紐付けます。日常タスクは既存のNotion運用を維持します。

## Current status

- Repository bootstrap: completed by `HIRANO-370`
- Product decision baseline: [`minori v2 要件定義書 v0.6`](./docs/requirements/v0.6/README.md)
- Phase 0 backlog migration: tracked by [`HIRANO-371`](https://linear.app/dooochi/issue/HIRANO-371/要件定義v06をリポジトリとlinearへ移行する)
- Technology stack: candidate only; adoption depends on Phase 0 PoC

次はLinearの `Phase 0 - Technical Validation` を進めます。Core 6全体や残り15機能の実装は、Phase 0の合否判定前には開始しません。

## Linear command

リポジトリ直下から `./scripts/linear` を使います。接続先はTeam `hirano` / Project `minori_v2` に固定され、Issue削除コマンドはありません。

```bash
./scripts/linear doctor
./scripts/linear list --state Todo --limit 50
./scripts/linear get --id HIRANO-394
```

詳細は [Linear workflow](./docs/linear.md) を参照してください。

## Documents

- [Development workflow](./docs/development.md)
- [Linear workflow](./docs/linear.md)
- [Phase 0 backlog mapping](./docs/phase0-backlog.md)
- [Requirements baseline](./docs/requirements/README.md)
- [Repository rules](./AGENTS.md)
