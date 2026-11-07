# minori_v2 Repository Rules

このファイルは `minori_v2` 配下で親ディレクトリの一般ルールより優先する。

## Communication

- 日本語で結論から簡潔に報告する。
- 日付・期限・対象期間は JST（Asia/Tokyo）で扱う。
- 未取得、未実行、結果未確認を成功として報告しない。

## Sources of truth

- 開発の目的、優先順位、完了条件は GitHub Issues `dooochi8/minori_v2`。進捗は private の共有Project `https://github.com/users/dooochi8/projects/3` の Status。
- コード、差分、レビュー、リリース履歴は Git / GitHub `dooochi8/minori_v2`。
- 仕様、設計判断、検証手順はこのリポジトリの `docs/`。現行の要件基準点は `docs/requirements/v0.7/`。`v0.6/` は不変の過去基準点。
- 新しい個人の日常タスクは Apple Reminders に追加する。個人の日常タスクの正本は Apple Reminders とする。
- 開発タスクは各リポジトリの GitHub Issues で管理する。
- 個人の日記と個人の調査メモは Obsidian の life vault に置く。
- 既存のタスクは今の場所に残す。移行と削除はしない。ほかの場所へ写さない。置き場の変更を理由にcloseしない。
- 仕事のタスクは会社のアカウントで管理する。個人の GitHub へは写さない。

## GitHub Issue workflow

- 実装・修正を伴う依頼は、同じ成果の既存Issueを確認する。なければ作業開始前に機能・成果単位で起票する。
- Phase 0はMilestone、親・子Issue、依存Issueへのリンクで計画を表し、関連要件IDとTest IDを記載する。旧HIRANO番号は `docs/github-issue-map.json` から移行先を読む。
- 説明、相談、読み取りだけのレビュー、変更を伴わない診断では自動起票しない。
- Project Statusは未着手 `Todo`、着手 `In Progress`、人の受入確認や必要な検証が未達なら `In Review`、完了条件と必要な実環境確認を満たして `Done`。Issueのopen/closedとは別に扱い、受入未達はopenを保つ。
- 取りやめは理由、重複は重複先URLをコメントして読み戻し、not plannedでcloseして再取得する。
- Issueは API・CLI・スクリプト・MCP等の自動化経由で削除しない。完全削除はユーザー本人がGitHub UIで行う。
- 終了時に変更内容、検証結果、未解決事項、成果物をIssueへ記録し、同じIssueを再取得して確認する。
- `life`、`dooochi-blog`、`minori_v2` の新規開発IssueはすべてGitHub UIのProjectsから共有Project #3に割り当て、Projectを開き直してIssue URLとStatusを確認する。gh認証にはproject scopeがないためUIを使い、token/scope追加・Actions・有料アプリを要求しない。未確認を完了扱いしない。
- 操作は既存認証のnative `gh` を使い、Issue/PRコマンドに必ず `--repo dooochi8/minori_v2` を付ける。本文は `--body-file`。書込前に対象を読み、書込後に同対象を再取得する。結果不明なら現在値を確認し、盲目的に再試行しない。wrapper/APIを新設しない。旧 `scripts/linear` は認証・通信前に拒否し、Linear API/MCPへ迂回しない。

詳細は `docs/github.md` と `.agents/skills/github-workflow/SKILL.md` を参照する。移行管理Issue #207が旧GitHub Issues禁止・Linear必須規則を置き換える。

## Repository skills

- 通常の開発は `.agents/skills/poteto-mode/SKILL.md` を標準入口とし、依頼に合うplaybookだけを選ぶ。既存の `dev-base` も同じ入口へ接続する。相談・読み取りレビューでは書込へ進まない。
- pstackの原文より、このファイルとユーザー・実行環境の上位指示を優先する。原文の固定モデル・専用agent・自動マージ例は、その環境での利用可否や操作許可を意味しない。移植範囲と制限は `docs/pstack-adoption.md`。
- スキルの正本は `.agents/skills/<name>/`。Claude側の `.claude/skills/<name>` は正本への相対リンクであり、二重編集しない。
- 一覧と使い分けは `docs/skills.md`、組み合わせ方は `docs/workflows.md` を参照し、必要なスキルだけ読む。
- 技術設計は `plan-eng-review`、画面・導線は `plan-design-review`、UIの実装品質は `emil-design-eng`、コードの文書化は `smart-docs` を使い分ける。
- 依存・連携・共通機能の導入前は `search-first`。認証・認可・外部入力・秘密情報・決済の変更は `security-review` で該当する境界を確認する。
- スキルの汎用例より、このファイルと既存の要件・開発ルールを優先する。Issue操作は `github-workflow` に従う。
- スキル追加・変更後は `bash scripts/sync-skills.sh --check` と `node --test tests/skills.test.mjs` で配置・参照を検査する。新規追加時は先に `bash scripts/sync-skills.sh` でリンクを作る。
- pstack資産の変更後は `python3 scripts/check_pstack.py` と `node --test tests/pstack.test.mjs` で固定原文・参照・ライセンスを検査する。上流更新の代わりにハッシュだけを変更しない。
- スキルの導入は、そのスキルの対話・評価・UI変更を開始する指示ではない。既存セッションで一覧が更新されない場合は、このリポジトリで新しいセッションを開始する。

## Codex development

- 開発用Codexのプロジェクト既定はGPT-6 Astra / xhigh。`low` / `medium` / `high` / `xhigh` / `max` すべてで同じ手順を適用し、ユーザーが明示した推論量を優先する。計画・実装・検証を同じ環境で完了でき、別モデルへの引継ぎは必須にしない。製品アプリのAIモデル設定は別に扱う。
- モデル設定・長い作業の再開時は `docs/codex.md`、ECCの採用範囲・更新時は `docs/ecc-adoption.md` を参照する。全資料・全スキルを毎回読み込まない。
- 依頼された実装・検証と、それに起因する修正まで進める。通常の実装判断やローカル検査の継続を再確認しない。結果を変える未確定の業務判断や未許可の不可逆操作だけ確認し、独立した作業は続ける。
- 独立した調査・検査は利用可能なツールでまとめ、依存する操作や同じ対象への書込は順に行う。サブエージェントは依頼・実行環境の条件を満たし、独立した担当範囲が有益な時だけ使う。
- プロジェクトの必須チェックを維持し、合格後は新しい変更・失敗・未解決の懸念がない限り同じ検査を繰り返さない。

## Git and GitHub workflow

- `main` は常に動作確認済みの状態を保つ。
- 通常の開発は `codex/issue-123-short-slug` 形式のブランチまたは独立worktreeで行う。
- 独立していない変更を並列化せず、同じファイルや同じ外部システムを複数担当で同時更新しない。
- コミットは Conventional Commits を基本にし、関連Issue IDを含める。例: `feat: add onboarding flow (#123)`。
- PRタイトルか本文にIssue IDを含め、目的、変更内容、検証結果、画面変更、残課題を記載する。
- PRは受入完了まで `Refs #N` を使い、自動closeキーワードを使わない。マージだけでProjectをDoneやIssueをcloseにしない。完了条件と必要な実環境確認後にDone・completed closeを行い再取得する。
- 初期セットアップ以外で `main` へ直接pushしない。GitHub Free・追加予算0を維持し、既存のmerge・deploy・実費利用の承認条件は変更しない。

## Implementation and verification

- アプリの技術スタックは未確定。決定後に `README.md` と `docs/development.md` のコマンドを更新する。
- 既存コード、設定、テストを先に読み、依頼範囲外の整理を追加しない。
- 秘密情報をコミットしない。`.env` は無視し、共有が必要なキー名だけ `.env.example` に置く。
- 認証は既存のGitHub認証を使い、token等の秘密情報をリポジトリへ保存しない。
- 変更に応じたテスト、lint、build、手動確認を実施する。使える検証が未整備なら、その事実と手動確認内容をPR・GitHub Issueへ残す。
- GUIや外部サービスを変更した場合は、対象URL・ID・範囲を確認し、操作後に同じ対象を再取得して照合する。

## Emilスキルの使い分け

全13本の用途と呼び出しは `docs/emil-skills.md`。Webの動きは `animate`、Expoは `animate-expo`、モバイルWebは `mobile-native`、Swiftは `write-swift`。レビューや改善計画の依頼だけで実装へ進めない。
