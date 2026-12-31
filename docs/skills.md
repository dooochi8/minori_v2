# minori_v2の開発支援スキル

通常の開発は、イシューの受け入れ条件から直接始め、必要なスキルだけを単独で呼びます（[AGENTS.md](../AGENTS.md) の「進め方」と [依頼の共通手順](harness/request-procedure.md)）。pstack69本（2026-12-16に0.9.188へ更新）と既存35本を合わせて計104本です（`tdd` はpstack入口へ切替）。グローバル環境へのインストールやアプリへの依存追加は不要です。Codexは[退役済み](codex.md)です。

## 使い分け

| スキル | 用途 |
|---|---|
| `orient` | 初めて読むリポジトリの構成・主要経路を把握 |
| `search-first` | 依存・連携・共通機能の導入前と、補助関数・SQL の述語・試験の土台を書く前に、既存実装と候補を比較 |
| `poteto-mode` | [AGENTS.md](../AGENTS.md) の「進め方」が挙げる場面で、playbookを選んで進める |
| `dev-base` | 既存の呼び出しを依頼の共通手順へ接続 |
| `grill-me` | 要件・設計の前提を一問ずつ詰める |
| `grilling` | 独立した質問をラウンドで確認する |
| `write-a-prd` | 問題・範囲・受け入れ条件をPRDへ整理 |
| `prd-to-issues` | PRDを成果単位のIssue案へ分解 |
| `github-workflow` | PR・CI・レビュー・マージを GitHub で扱う。実装イシューは `docs/linear.md` |
| `fuzz-release` | ファジングの反例を、重複確認・起票・再現テスト・修正の Draft PR まで進める。扱いと止める条件は `scripts/fuzz-release.mjs` が判定する |
| `handoff-brief` | 別のクラウドセッションへイシューを渡す最初の依頼文を、[依頼の共通手順](harness/request-procedure.md)の数行の形で `scripts/handoff-brief.mjs` から作る |
| `mistake-to-rule` | 同じレビュー指摘・繰り返すミスを、型・lint・`harness.config.json` のルールと試験へ変え、悪例で失敗することを示す |
| `plan-handoff` | 別担当へ作業を渡す場合の実行指示書 |
| `plan-eng-review` | 実装前の技術設計・データ・エラー処理のレビュー |
| `plan-design-review` | 画面導線・空・エラー・読み込み中の状態をレビュー |
| `emil-design-eng` | UI・操作感・アニメーション・アクセシビリティを改善 |
| `tdd` | 失敗テストから最小の修正へ進める |
| `debug` | 再現・仮説・切り分けで原因を特定 |
| `verify` | テスト・型・lint・手動確認の証拠を残す。client・api を起動して操作・撮影する手順と機能ごとの検証レシピ（`references/runtime.md`、`features/`）を持つ |
| `review-diff` | 差分の不具合・単純化余地をレビュー |
| `thermos` | thermo-nuclearの2種類のレビュー（バグ・セキュリティと保守性）を並行に行い統合。kashira の Thermos 指摘と同じ観点を手元で先に確認する |
| `no-prose` | 構造化されていないエージェント向けの文章（AGENTS.md・スキル等）を監査し、機械で守れる規則を検査へ移して残りを盲検の除去評価で削る上流版。このリポジトリでは `docs/harness/agent-claims.json` と `pnpm verify` の照合に従う |
| `correct` | 繰り返すミスを構造・型・lint・試験で再発不能にする上流版。このリポジトリのルール追加は `mistake-to-rule` と `harness.config.json` に従う |
| `poteto-help` | pstackのスキル・playbook・原則の選び方を質問する |
| `security-review` | 認証・認可・外部入力・秘密情報・決済の変更を確認 |
| `improve-codebase-architecture` | 設計上の摩擦と改善案を整理 |
| `show-me` | 構造・処理順・比較を必要に応じて図解 |
| `smart-docs` | コードを根拠に構成・主要フローを文書化 |
| `empirical-prompt-tuning` | 独立実行の証拠を使って指示文を評価・改善 |

Claude Codeでは `/plan-eng-review` のように指定します。一覧に出ない既存セッションでは新しいセッションを開始してください。必要なら `.agents/skills/plan-eng-review/SKILL.md` のように対象ファイルを明示できます。

導入だけではスキル内の対話・反復評価や画面変更を開始しません。レビュー依頼と実装依頼を区別し、常に [AGENTS.md](../AGENTS.md) と [要件基準点](requirements/v0.7/README.md) を優先します。


## 配置と検査

- 正本: `.agents/skills/<name>/`。参照文書・補助スクリプト・ライセンスも同梱。
- Claude: `.claude/skills/<name>` から正本への相対リンク。`.agents/skills` に無い名前は `.cursor/skills/<name>`（Matt Pocock skills）へリンクし、同名なら `.agents/skills` を優先する（[導入元](skill-sources.md)）。
- 説明: [組み合わせ方](workflows.md)、[導入元と調整点](skill-sources.md)。
- Issue本文: [共通テンプレート](../templates/github-issue.md)。実操作は [GitHub手順](github.md) を使用。

```bash
bash scripts/sync-skills.sh
bash scripts/sync-skills.sh --check
node --test tests/skills.test.mjs
```

同期は欠けたリンクだけを作ります。不正なリンク、既存の実ディレクトリ、正本のない項目は検出して停止し、自動削除・上書きしません。既存の `pnpm test` / CIでもスキルの配置テストが実行されます。

これは取り込み時点のコピーです。dev-baseとの自動同期は行いません。更新時は差分・出典・参照先を確認し、minori_v2のrepo明示とGitHub運用を汎用版で上書きしないでください。

ECC由来の2スキルと検証観点を既存19スキルへ統合しています。[採用範囲](ecc-adoption.md)に出典と調整点を記録しています。新規プロジェクト用の `project-start` はこの既存アプリへ導入していません。

配置テストは全スキルの自動発動・対話品質・反復評価の収束を証明するものではありません。今回、それらの実行評価やアプリUI変更は行っていません。

UI・アニメーション向け12本を追加しました。[Emil全13本の一覧](emil-skills.md)を参照してください。

## pstackの使い方

調査・設計・検証・レビューのスキルは、`poteto-mode` を通さず単独で呼びます。[poteto-mode](../.agents/skills/poteto-mode/SKILL.md) を使う場面では、入口と実行対応を読み、依頼に合うplaybookだけを選びます。大きな移行は `figure-it-out` が固有の工程を設計します。

pstack69本の名前は [固定manifestのskills](pstack-manifest.json)、用途は各 `SKILL.md` の description（manifest の説明は取り込み時の記録で、後から変えた分は反映しない）、採用範囲・依存・更新・既知失敗は [pstack採用記録](pstack-adoption.md) にあります。`how` / `why` は根拠調査、`architect` / `arena` は設計比較、`interrogate` は独立レビュー、`swarm` は分担、`setup-pstack` は依頼された個別設定に使います。専用plugin agent/hooksは導入していません。plugin agentの定義は原文として `poteto-mode/references/plugin-agents/` にあり、通常エージェントへ渡して使います。

画面を変えるPRは、操作動画をPR本文かコメントに付ける。画面を変えないPRには付けない。動画ファイルはGitに入れない。同じ規則は [実行対応](../.agents/skills/poteto-mode/references/runtime.md) の Opening a PR にも書いてある。

`bash scripts/sync-skills.sh --check` と配置試験に加え、`python3 scripts/check_pstack.py`、`node --test tests/pstack.test.mjs` で原文・参照・ライセンス・リンクを検査します。限定シナリオの結果は採用記録へ分けて記載し、全スキルの実行評価と呼びません。
