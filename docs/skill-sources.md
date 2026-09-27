# スキルの導入元

2026-09-22 JSTにローカルdev-baseの19スキルを取り込みました。
元リポジトリは `dooochi8/dev-base`、関連IssueはHIRANO-395、取り込み先はHIRANO-396です。

元のHEADは `1265178346d2124ab9653afdcf80f62b6cc863f2` ですが、取り込み対象にはその後の未コミット追加（smart-docs、emil-design-eng、plan-eng-review、plan-design-review）も含みます。そのため、このコミットだけで19本すべてを再現できるとは扱いません。このリポジトリの保存内容を導入時点の正本とします。

| スキル | 導入元・保持するもの |
|---|---|
| dev-base / orient / debug / tdd / verify / review-diff / plan-handoff / grill-me / write-a-prd / prd-to-issues / improve-codebase-architecture | dev-baseの既存パッケージ。参照文書とagents設定をそのまま保持 |
| grilling | ユーザー環境のCodex版、上流はmattpocock/skills。`../.agents/skills/grilling/references/upstream.md` に上流記録 |
| show-me | HumanLayer由来のユーザー環境版。上流参照: https://github.com/humanlayer/skills |
| smart-docs | sopaco/deepwiki-rs由来のユーザー環境版。パッケージ内に `UPSTREAM.md` / MIT `LICENSE` |
| plan-eng-review / plan-design-review | ユーザー環境の共有スキルをdev-baseで汎用化した版。判定基準とレビュー境界を保持 |
| emil-design-eng | https://github.com/emilkowalski/skills のcommit `85e8e2363b713506e1d5b6e07a0eb2da66be1bc3`。`references/upstream.md` / `UPSTREAM.md` / MIT `LICENSE` を保持 |
| empirical-prompt-tuning | ユーザーの共有スキルをdev-baseで相対パス化した版。採点スクリプトと参照資料を保持 |
| linear-workflow | 合意済みの開発運用。minori_v2の固定Team/Projectと既存CLIへ適合 |

## minori_v2での調整

- 正本をリポジトリ直下から `.agents/skills/` へ移し、Claude側を相対リンクに変更。
- linear-workflowのみ、汎用版の接続初期化・ファイル引数・親Issue引数を既存CLIが扱うコマンドへ変更。接続先・削除禁止・再取得確認を維持。
- `docs/workflows.md` と `templates/linear-issue.md` を移植。ワークフローには既存の要件・Linear運用の優先を明記。
- 元のdev-base、ユーザー領域のスキル、アプリコード、既存Linear CLI、要件書、依存関係は変更していない。

出典記録は元の著作権・ライセンスを変更するものではありません。検査は配置・参照・既存回帰の確認であり、全スキルの実行評価ではありません。
