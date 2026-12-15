# minori_v2 Repository Rules

このファイルは `minori_v2` 配下で親ディレクトリの一般ルールより優先する。ここには自動検査で捕まえられない判断だけを書く。各主張の分類と、機械化した規則の検査先は `docs/harness/agent-claims.json` が持ち、`pnpm verify` が照合する。

## Communication

- 日本語で結論から簡潔に報告する。
- 日付・期限・対象期間は JST（Asia/Tokyo）で扱う。
- 未取得、未実行、結果未確認を成功として報告しない。

## Sources of truth

- 実装イシュー（目的・優先順位・進捗・完了条件）の正本は Linear。ワークスペース `dooochi`、チーム `hirano`、プロジェクト [minori_v2](https://linear.app/dooochi/project/minori-v2-30a272d6c662)。手順は `docs/linear.md`。
- Linear の読み書きは Linear MCP または Linear 公式の手順を使う。独自の API ラッパを新設しない。
- PR、CI、レビュー（Thermos を含む）、マージは GitHub `dooochi8/minori_v2`。手順は `docs/github.md` と `.agents/skills/github-workflow/SKILL.md`。
- 共有 GitHub Project #3（`https://github.com/users/dooochi8/projects/3`）は実装進捗の正本にしない。新規の実装イシューを Project #3 に追加しない。
- 仕様、設計判断、検証手順はこのリポジトリの `docs/`。現行の要件基準点は `docs/requirements/v0.7/`。
- 個人の日記と個人の調査メモは Obsidian の life vault に置く。`life` リポジトリは対象外。
- 既存のタスクは今の場所に残す。移行と削除はしない。ほかの場所へ写さない。置き場の変更を理由にcloseしない。既存の GitHub Issue は自動で移さない。消さない。追跡先の変更を理由にcloseしない。新規の実装 GitHub Issue は作らない。
- 仕事のタスクも Notion を正本とし、会社のアカウントで管理する。個人の GitHub へは写さない。

## 実装イシュー

- 実装・修正を伴う依頼は、同じ成果の既存 Linear イシューを確認する。なければ作業開始前に機能・成果単位で起票する。
- 説明、相談、読み取りだけのレビュー、変更を伴わない診断では自動起票しない。
- Phase 0は親イシュー、子イシュー、依存で計画を表し、関連要件IDとTest IDを記載する。
- 終了時に変更内容、検証結果、未解決事項、成果物を同じ Linear イシューへ記録し、読み戻す。

## 進め方

- 通常の開発は `.agents/skills/poteto-mode/SKILL.md` を標準入口とし、依頼に合うplaybookだけを選ぶ。相談・読み取りレビュー・改善計画だけの依頼では書込へ進まない。
- 依頼の共通手順は `docs/harness/request-procedure.md`。
- pstackやスキルの原文より、このファイルとユーザー・実行環境の上位指示を優先する。原文の固定モデル・専用agent・自動マージ例は、その環境での利用可否や操作許可を意味しない。
- スキルの導入は、そのスキルの対話・評価・UI変更を開始する指示ではない。
- 同名のスキルは `.agents/skills`（pstack）を `.cursor/skills` より優先する。
- 依頼された実装・検証と、それに起因する修正まで進める。通常の実装判断やローカル検査の継続を再確認しない。結果を変える未確定の業務判断や未許可の不可逆操作だけ確認し、独立した作業は続ける。
- 独立した調査・検査は利用可能なツールでまとめ、依存する操作や同じ対象への書込は順に行う。サブエージェントは依頼・実行環境の条件を満たし、独立した担当範囲が有益な時だけ使う。
- プロジェクトの必須チェックを維持し、合格後は新しい変更・失敗・未解決の懸念がない限り同じ検査を繰り返さない。
- 既存コード、設定、テストを先に読み、依頼範囲外の整理を追加しない。
- 認証・認可・外部入力・秘密情報・決済の変更は `security-review` で該当する境界を確認する。
- pstack資産は上流更新の代わりにハッシュだけを変更しない。

## Git and GitHub workflow

- `main` は常に動作確認済みの状態を保つ。
- 通常の開発は `codex/issue-123-short-slug` 形式のブランチまたは独立worktreeで行う。
- 独立していない変更を並列化せず、同じファイルや同じ外部システムを複数担当で同時更新しない。
- コミットは Conventional Commits を基本にし、関連する Linear イシュー IDを含める。例: `feat: add onboarding flow (HIRANO-123)`。
- PR本文には対応する Linear イシュー ID（例 `HIRANO-123`）を書き、PR テンプレートの項目を埋める。
- Linear は、PR タイトルにイシュー ID がある PR がマージされると、GitHub 連携で自動的に Done になる。PR がイシューの完了条件をすべて満たすときだけ、タイトルに `(HIRANO-123)` を書く。実環境確認や人の受入など、PR の外に完了条件が残るときは、タイトルに ID を入れず（ブランチ名は `codex/issue-123-…` のままでよい。Linear が結び付ける `hirano-123` の形はブランチ名に入れない）、本文に `Part of HIRANO-123` と書く。どちらの場合も、マージ後に同じイシューの状態を読み戻す。
- 既存の GitHub Issue に触れる PR は、受入完了まで `Refs #N` を使い、自動closeキーワードを使わない。PR のマージで既存 GitHub Issue を close しない。
- 初期セットアップ以外で `main` へ直接pushしない。push 前のフックを回避しない。GitHub Pro を維持し、larger runners を使わず、追加予算は0とし、既存のmerge・deploy・実費利用の承認条件は変更しない。

## Implementation and verification

- 認証は既存のGitHub認証を使い、token等の秘密情報をリポジトリへ保存しない。
- 変更に応じたテスト、lint、build、手動確認を実施する。使える検証が未整備なら、その事実と手動確認内容をPRと対応する Linear イシューへ残す。
- GUIや外部サービスを変更した場合は、対象URL・ID・範囲を確認し、操作後に同じ対象を再取得して照合する。

## エージェント行動規範（ハーネス）

コードベースの清潔さと決定論的な検証を最優先する。動くだけのコードで完了にしない。守らせたい内容は、この文書に文を足さず、lint・型・`harness.config.json` のルール・テストへ移す。設計の正本は dev-base の `docs/harness.md`。

1. **根本原因を直す。** 既存の古いパターンや技術的負債を真似しない。不透明なフラグや `as` による強制アサーションで症状を隠さない。設計の不一致はデータフローや構造から直す。意図は名前と型で、制約はlint・型・テストで表す。
2. **検証を主作業にする。** 変更後に `pnpm verify` を自分で実行し、出力を根拠に報告する。UIや挙動の変更は、検証ログ・スクリーンショット・操作手順を人間向けに示す。エッジケースと異常系はテストで示す。
3. **ミスをルールにする。** エージェントが誤用しやすいパターンや繰り返すミスに気づいたら、自然言語の注意書きではなく、lintルール・型制約・`harness.config.json` のルールで機械的に防ぐ案を人間に提案する。レビュー指摘を直したら `docs/harness/mistakes.md` に記録し、同じ分類キーが2回目になったら `mistake-to-rule` スキルでルールにする。

## Agent skills

- Issue tracker: Linear。`docs/agents/issue-tracker.md`。
- Triage labels: 既定の5ラベル。`docs/agents/triage-labels.md`。
- Domain docs: single-context（ルートの `GLOSSARY.md` と `docs/adr/`）。`docs/agents/domain.md`。
