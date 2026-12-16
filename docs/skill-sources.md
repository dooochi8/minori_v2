# スキルの導入元

2026-09-22 JSTにローカルdev-baseの19スキルを取り込みました。
以下の取り込み記録は履歴です。現在の実装イシューは [Linear手順](linear.md)、PR・CI・レビュー・マージは [GitHub手順](github.md) と `github-workflow` です。旧 `scripts/linear` は通信前に停止したままです。原文・取り込み当時の記録は保持します。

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

## ECC / GPT-6 Astra対応（2026-09-27 JST）

HIRANO-413で、dev-base commit `5d48e37aa86181ea0014724be152441e4937a823`（HIRANO-412 / [PR #3](https://github.com/dooochi8/dev-base/pull/3)）を固定して追加反映しました。

- `search-first` / `security-review` を追加し、計21スキルに更新。
- `dev-base` / `verify` / `review-diff` の対象部分を更新。verifyのECC出典・MITライセンスを保持。
- Codexの `gpt-6-astra` / `xhigh` 設定と、長い作業の再開・必要な検証で完了する運用を追加。
- 同日の追加依頼で `low` / `medium` / `high` / `xhigh` / `max` をCLI/UIで選ぶ手順を整備。既定はxhighを維持し、全段階で共通の手順を適用する。
- minori_v2専用の `linear-workflow`、既存の同期スクリプト、他のスキルは維持。`project-start` は導入しない。

その後、Codexの設定と推論量の手順はHIRANO-685で[退役](codex.md)した。

ECCの固定commit・対応表・利用条件は [ECCの採用範囲](ecc-adoption.md) を参照してください。元のdev-baseやグローバル設定を変更する処理はありません。

## Emil全13本への拡張（2026-09-28 JST）

HIRANO-417でcommit `d16ebe60d09a5ba2afcb7054ede9d0a10c9f6128` に固定し、既存emil-design-engの原文を更新、残り12本を追加。[一覧と使い方](emil-skills.md)を参照。以前の中心スキルのみの導入記録は履歴。全パッケージにMITライセンス・原文・付属資料・出典を保持。

## pstackを標準入口へ適応（2026-10-03 JST）

HIRANO-427でdev-base commit `ea9feaaf42350477a5cfded23dd1de64a29e9397` のpstack構成を移植。上流は `michael-denyer/pstack-claude` のversion `0.9.63` / commit `b1f7a460cc52eecc2d913313a307d6e22bb440ff`。54スキル・23playbook・参照・補助スクリプト・MIT/NOTICEを保持しました。

保存先はminoriの `.agents/skills` 正本とClaude相対リンクを維持。poteto-modeを標準入口にし、dev-baseを接続、tddを切り替え、既存入口を履歴保存。既存Linear CLI・verify・ECC・Emil・モデル設定を保持し、計86スキル。[固定manifest](pstack-manifest.json) と [採用判断・検証・制限](pstack-adoption.md) を参照。個人設定やnative plugin/hooksはコピーしていません。

2026-12-16に上流 `michael-denyer/pstack-claude` のversion `0.9.188` / commit `843f044e93e711ab78a4dbbf617570ca0873f676` から直接再取り込みしました（前回は2026-12-11の0.9.185）。69スキル・22playbook・plugin agent定義4件・MIT（pstack、cursor-team-kit、thermos）/NOTICEを保持し、計104スキル（HIRANO-547 の `fuzz-release` を含む）。手順は `scripts/import_pstack.py` と [採用記録](pstack-adoption.md)。

## Matt Pocock skills を Claude Code から参照（2026-12-12 JST）

HIRANO-648で、`.cursor/skills/<name>/SKILL.md` を持つスキルも `scripts/sync-skills.sh` が `.claude/skills/<name>` → `../../.cursor/skills/<name>` のリンクで参照するようにしました。同名なら pstack（`.agents/skills`）を優先し、`.cursor` 側はリンクしません。重なる6本（grill-me、grilling、improve-codebase-architecture、prototype、tdd、teach）を除く21本が加わり、Claude Code から計125スキル（`.agents/skills` の104本を含む）。導入元は `.cursor/skills/skills-lock.json`（`mattpocock/skills`）、ライセンスは `.cursor/skills/LICENSE`。

- `.cursor/skills` 直下のファイル（`LICENSE`、`skills-lock.json`）と SKILL.md の無いディレクトリはスキルとして扱わずに飛ばす。21本が揃っていることは `tests/skills.test.mjs` が `skills-lock.json` と照合する。`.cursor/skills` はコピー導入だけに対応し、シンボリックリンクがあれば同期を止める。
- `code-review` は Claude Code 組み込みの `/code-review` と同名で、このリポジトリではプロジェクトのスキル（Matt Pocock 版）が呼ばれる想定。
- Matt Pocock skills が同名のスキル（tdd、grilling など）を呼ぶと、Claude Code では pstack 版が動く。
- 起票先などスキルの手順が AGENTS.md と食い違うときは AGENTS.md を優先する（実装イシューは Linear、新規の GitHub Issue は作らない）。
