# minori_v2 Repository Rules

このファイルは `minori_v2` 配下で親ディレクトリの一般ルールより優先する。

## Communication

- 日本語で結論から簡潔に報告する。
- 日付・期限・対象期間は JST（Asia/Tokyo）で扱う。
- 未取得、未実行、結果未確認を成功として報告しない。

## Sources of truth

- 開発の目的、優先順位、状態、完了条件は Linear Project `minori_v2`。
- コード、差分、レビュー、リリース履歴は Git / GitHub `dooochi8/minori_v2`。
- 仕様、設計判断、検証手順はこのリポジトリの `docs/`。現行の要件基準点は `docs/requirements/v0.7/`。`v0.6/` は不変の過去基準点。
- 日常タスクや定常業務はこのリポジトリへ混在させず、既存の Notion 運用を維持する。

## Linear workflow

- Team は `hirano`、Project は `minori_v2` を使う。
- 実装・修正を伴う依頼は、同じ成果の既存Issueを確認する。なければ作業開始前に機能・成果単位で起票する。
- Phase 0ではProject Milestone、親Issue、Sub-issue、`blocks`関係で計画を表す。各Issueに関連要件IDとTest IDを記載する。
- 説明、相談、読み取りだけのレビュー、変更を伴わない診断では自動起票しない。
- 着手時は `In Progress`、人の確認が必要なら `In Review`、完了条件と検証を満たしたら `Done` にする。
- 不要になったIssueは理由をコメントして `Canceled`、重複は重複先を示して `Duplicate` にする。
- Linear Issueは API・CLI・スクリプト・MCP等の自動化経由で削除しない。完全削除はユーザー本人がLinear UIで行う。
- 終了時に変更内容、検証結果、未解決事項、成果物をIssueへ記録し、同じIssueを再取得して確認する。
- 取り込み済み要件書にある「GitHub Issue」は履歴上の表現であり、現在はLinear Issueとして扱う。GitHub Issuesを再有効化しない。
- リポジトリ内からのLinear操作は `./scripts/linear` を使う。Team `hirano` とProject `minori_v2` のスコープ確認を迂回して直接APIを操作しない。

詳細は `docs/linear.md` を参照する。

## Repository skills

- 通常の開発は `.agents/skills/poteto-mode/SKILL.md` を標準入口とし、依頼に合うplaybookだけを選ぶ。既存の `dev-base` も同じ入口へ接続する。相談・読み取りレビューでは書込へ進まない。
- pstackの原文より、このファイルとユーザー・実行環境の上位指示を優先する。原文の固定モデル・専用agent・自動マージ例は、その環境での利用可否や操作許可を意味しない。移植範囲と制限は `docs/pstack-adoption.md`。
- スキルの正本は `.agents/skills/<name>/`。Claude側の `.claude/skills/<name>` は正本への相対リンクであり、二重編集しない。
- 一覧と使い分けは `docs/skills.md`、組み合わせ方は `docs/workflows.md` を参照し、必要なスキルだけ読む。
- 技術設計は `plan-eng-review`、画面・導線は `plan-design-review`、UIの実装品質は `emil-design-eng`、コードの文書化は `smart-docs` を使い分ける。
- 依存・連携・共通機能の導入前は `search-first`。認証・認可・外部入力・秘密情報・決済の変更は `security-review` で該当する境界を確認する。
- スキルの汎用例より、このファイルと既存の要件・開発ルールを優先する。Linear操作は既存の `./scripts/linear` を使う。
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
- 通常の開発は `codex/HIRANO-123-short-slug` 形式のブランチまたは独立worktreeで行う。
- 独立していない変更を並列化せず、同じファイルや同じ外部システムを複数担当で同時更新しない。
- コミットは Conventional Commits を基本にし、関連Issue IDを含める。例: `feat: add onboarding flow (HIRANO-123)`。
- PRタイトルか本文にIssue IDを含め、目的、変更内容、検証結果、画面変更、残課題を記載する。
- PRマージだけでLinearを自動的にDoneにしない。完了条件と必要な実環境確認を満たしてからDoneにする。
- 初期セットアップ以外で `main` へ直接pushしない。

## Implementation and verification

- アプリの技術スタックは未確定。決定後に `README.md` と `docs/development.md` のコマンドを更新する。
- 既存コード、設定、テストを先に読み、依頼範囲外の整理を追加しない。
- 秘密情報をコミットしない。`.env` は無視し、共有が必要なキー名だけ `.env.example` に置く。
- Linear API Tokenは環境変数またはユーザー領域だけで管理し、リポジトリへ保存しない。
- 変更に応じたテスト、lint、build、手動確認を実施する。使える検証が未整備なら、その事実と手動確認内容をPR・Linearへ残す。
- GUIや外部サービスを変更した場合は、対象URL・ID・範囲を確認し、操作後に同じ対象を再取得して照合する。

## Emilスキルの使い分け

全13本の用途と呼び出しは `docs/emil-skills.md`。Webの動きは `animate`、Expoは `animate-expo`、モバイルWebは `mobile-native`、Swiftは `write-swift`。レビューや改善計画の依頼だけで実装へ進めない。
