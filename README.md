# minori_v2

`minori_v2` の開発リポジトリです。プロダクト要件は v0.7 を基準点とし、技術スタックは Phase 0 の検証に合格した場合だけ正式採用します。

## Management

- 実装イシュー: [Linear プロジェクト minori_v2](https://linear.app/dooochi/project/minori-v2-30a272d6c662)（[手順](./docs/linear.md)）
- PR・CI・レビュー・マージ: [GitHub `dooochi8/minori_v2`](https://github.com/dooochi8/minori_v2)（[手順](./docs/github.md)）
- Specifications and decisions: [`docs/`](./docs/)

実装の目的・進捗・完了条件は Linear、コード変更は GitHub のブランチと PR に置きます。日常タスクは Notion のままです。

## Current status

以下のHIRANO番号は履歴です。現在の実装イシューは Linear の minori_v2 で確認します。

- Repository bootstrap: completed by `HIRANO-370`
- Product decision baseline: [`minori v2 要件定義書 v0.7`](./docs/requirements/v0.7/README.md)
- Phase 0 backlog migration: tracked by [`HIRANO-371`](https://linear.app/dooochi/issue/HIRANO-371/要件定義v06をリポジトリとlinearへ移行する)
- Technology stack: candidate only; adoption depends on Phase 0 PoC

Phase 0の現状は [Linear の minori_v2](https://linear.app/dooochi/project/minori-v2-30a272d6c662) で確認します。2026-10-28時点の GitHub 移行先は [対応表](docs/github-issue-map.json) です。Core 6全体や残り15機能の実装は、Phase 0の合否判定前には開始しません。

旧 `scripts/linear` は通信前に拒否します。実装イシューの読み書きは [Linear手順](./docs/linear.md)、PRは [GitHub手順](./docs/github.md) です。

## Workspace

Node.js 24とpnpm 11を利用します。Corepackを有効にした新規環境では、次のコマンドで依存関係とworkspaceを再現できます。

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm verify
```

`pnpm verify` はlint、workspace境界検査、ハーネス検査、typecheck、test、buildを順に実行します。個別に確認する場合は次の実コマンドを使います。

```bash
pnpm lint
pnpm check:boundaries
pnpm check:harness
pnpm typecheck
pnpm test
pnpm build
```

Pull RequestではGitHub Actionsが同じ検査をNode.js 24／pnpm 11で実行します。依存キャッシュはpnpm lockfileをキーにし、workflow権限はリポジトリ内容の読み取りだけです。CIはSecretを参照せず、artifactも生成しません。

workspaceは `apps/client`、`apps/api`、`apps/ios`、`packages/contracts`、`packages/features`、`packages/db` で構成します。各packageの `minori.environment` を使い、client/shared packageからserver専用packageへ直接・推移的に依存する変更を `pnpm check:boundaries` で拒否します。

`apps/client` はReact Router v7 Framework ModeのSPA、`apps/api` はHono on Cloudflare Workers、`apps/ios` は同じWeb成果物を読むCapacitor 8 shellです。これはPhase 0の検証候補であり、技術スタックの正式採用ではありません。起動・build手順は [Development workflow](./docs/development.md) を参照してください。

## Documents

- [pstack標準入口と開発支援スキル102本](./docs/skills.md)
- [pstackの採用範囲・検証・既知の制限](./docs/pstack-adoption.md)
- [GPT-6 Astraでの開発設定](./docs/codex.md): low / medium / high / xhigh / max に対応（既定: xhigh）
- [ECCの採用範囲と出典](./docs/ecc-adoption.md)
- [スキルの組み合わせ](./docs/workflows.md)
- [Development workflow](./docs/development.md)
- [Database migration](./docs/database.md)
- [最初の園と owner を作る運営 CLI](./docs/owner-bootstrap.md)
- [Linearで実装イシューを扱う](./docs/linear.md)
- [PR・CI・レビュー・マージ](./docs/github.md)
- [Phase 0 backlog mapping](./docs/phase0-backlog.md)
- [Requirements baseline](./docs/requirements/README.md)
- [Repository rules](./AGENTS.md)

EmilのUI・アニメーションスキル全13本は[一覧と使い方](docs/emil-skills.md)を参照してください。
