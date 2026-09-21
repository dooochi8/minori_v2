# Development workflow

## Repository settings

- GitHub repositoryはprivate。
- GitHub Issuesは無効化し、開発タスクはLinearへ集約する。
- merge commitは無効、squash mergeとrebase mergeは有効。
- マージ後の作業ブランチは自動削除する。
- 現在のGitHubプランではprivate repositoryのbranch protectionを設定できない。プラン変更までは `AGENTS.md` の「初期セットアップ以外はPR経由」を運用ルールとして守る。

## Before implementation

1. Linear Project `minori_v2` で同じ成果のIssueを確認する。
2. 既存Issueがなければ、目的、対象範囲、完了条件、参照・依存を記載して起票する。
3. Issueを `In Progress` にし、`codex/HIRANO-123-short-slug` 形式のブランチを作る。
4. 仕様や設計判断が必要なら、コードより先に `docs/` へ記録する。

## During implementation

- 機能・成果単位をIssueとし、実装手順だけでIssueを細分化しない。
- 担当、依存関係、検証、再開の単位が分かれる場合だけSub-issueやworktreeへ分ける。
- 同じファイルや同じ外部システムへの競合する並列作業を避ける。
- 依頼範囲内で実装と検証まで進め、結果を変える未確定判断だけ確認する。

## Pull request

- PRタイトルまたは本文にLinear Issue IDを含める。
- 目的、変更内容、対象外、検証結果、画面変更、リスク、残課題を記載する。
- UI変更がある場合はスクリーンショットまたは動画を添える。
- 検証未実施項目を成功として扱わない。

## Completion

1. 必要なテスト、lint、build、手動確認を行う。
2. PRをマージし、必要なら実環境を再取得して確認する。
3. Linearへ変更内容、検証結果、未解決事項、成果物を記録する。
4. 人の確認待ちは `In Review`、完了条件を満たしたら `Done` にする。
5. Linear IssueとGitHub PRの両方を再取得し、ID・状態・内容を確認する。

## Commands

技術スタック確定後に、以下を実コマンドへ置き換える。

```text
setup: TBD
dev: TBD
test: TBD
lint: TBD
build: TBD
```
