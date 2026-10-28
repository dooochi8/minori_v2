# minori_v2

`minori_v2` の開発リポジトリです。プロダクト要件は v0.7 を基準点とし、技術スタックは Phase 0 の検証に合格した場合だけ正式採用します。

## Management

- Development tracking: [GitHub Issues](https://github.com/dooochi8/minori_v2/issues) / [共有Project #3](https://github.com/users/dooochi8/projects/3)
- Source and review: [GitHub `dooochi8/minori_v2`](https://github.com/dooochi8/minori_v2)
- Specifications and decisions: [`docs/`](./docs/)

開発・システム改善はGitHub Issueを入口にし、コード変更はGitHubのブランチとPRへ紐付けます。日常タスクは既存のNotion運用を維持します。

## Current status

以下のHIRANO番号は履歴です。現在の状態は移行先Issueを確認してください。

- Repository bootstrap: completed by `HIRANO-370`
- Product decision baseline: [`minori v2 要件定義書 v0.7`](./docs/requirements/v0.7/README.md)
- Phase 0 backlog migration: tracked by [`HIRANO-371`](https://linear.app/dooochi/issue/HIRANO-371/要件定義v06をリポジトリとlinearへ移行する)
- Technology stack: candidate only; adoption depends on Phase 0 PoC

Phase 0の現状は [GitHub移行対応表](docs/github-issue-map.json) から対象Issueを読み、共有Projectで確認します。Core 6全体や残り15機能の実装は、Phase 0の合否判定前には開始しません。

## GitHub command

既存認証のnative `gh` を使い、repoを毎回明示します。新規IssueはGitHub UIで共有Project #3へ追加し、同じIssue URLとStatusを読み戻します。旧 `scripts/linear` は通信前に拒否します。

```bash
gh issue list --repo dooochi8/minori_v2 --state all --limit 1000
gh issue view 207 --repo dooochi8/minori_v2 --comments
```

詳細は [GitHub workflow](./docs/github.md) を参照してください。

## Workspace

Node.js 24とpnpm 11を利用します。Corepackを有効にした新規環境では、次のコマンドで依存関係とworkspaceを再現できます。

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm verify
```

`pnpm verify` はlint、workspace境界検査、typecheck、test、buildを順に実行します。個別に確認する場合は次の実コマンドを使います。

```bash
pnpm lint
pnpm check:boundaries
pnpm typecheck
pnpm test
pnpm build
```

Pull RequestではGitHub Actionsが同じ検査をNode.js 24／pnpm 11で実行します。依存キャッシュはpnpm lockfileをキーにし、workflow権限はリポジトリ内容の読み取りだけです。CIはSecretを参照せず、artifactも生成しません。

workspaceは `apps/client`、`apps/api`、`apps/ios`、`packages/contracts`、`packages/features`、`packages/db` で構成します。各packageの `minori.environment` を使い、client/shared packageからserver専用packageへ直接・推移的に依存する変更を `pnpm check:boundaries` で拒否します。

`apps/client` はReact Router v7 Framework ModeのSPA、`apps/api` はHono on Cloudflare Workers、`apps/ios` は同じWeb成果物を読むCapacitor 8 shellです。これはPhase 0の検証候補であり、技術スタックの正式採用ではありません。起動・build手順は [Development workflow](./docs/development.md) を参照してください。

## Documents

- [pstack標準入口と開発支援スキル86本](./docs/skills.md)
- [pstackの採用範囲・検証・既知の制限](./docs/pstack-adoption.md)
- [GPT-6 Astraでの開発設定](./docs/codex.md): low / medium / high / xhigh / max に対応（既定: xhigh）
- [ECCの採用範囲と出典](./docs/ecc-adoption.md)
- [スキルの組み合わせ](./docs/workflows.md)
- [Development workflow](./docs/development.md)
- [Database migration](./docs/database.md)
- [GitHub workflow](./docs/github.md)
- [Phase 0 backlog mapping](./docs/phase0-backlog.md)
- [Requirements baseline](./docs/requirements/README.md)
- [Repository rules](./AGENTS.md)

EmilのUI・アニメーションスキル全13本は[一覧と使い方](docs/emil-skills.md)を参照してください。
