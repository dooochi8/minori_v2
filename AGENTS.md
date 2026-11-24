# minori_v2 Repository Rules

このファイルは `minori_v2` 配下で親ディレクトリの一般ルールより優先する。

## Communication

- 日本語で結論から簡潔に報告する。
- 日付・期限・対象期間は JST（Asia/Tokyo）で扱う。
- 未取得、未実行、結果未確認を成功として報告しない。

## Sources of truth

- 実装イシュー（目的・優先順位・進捗・完了条件）の正本は Linear。ワークスペース `dooochi`、チーム `hirano`、プロジェクト [minori_v2](https://linear.app/dooochi/project/minori-v2-30a272d6c662)。手順は `docs/linear.md`。
- Linear の読み書きは Linear MCP または Linear 公式の手順を使う。旧 `scripts/linear` は退役したままで、復活させない。独自の API ラッパも新設しない。
- PR、CI、レビュー（Thermos を含む）、マージは GitHub `dooochi8/minori_v2`。PR本文には対応する Linear イシュー ID（例 `HIRANO-123`）を書く。手順は `docs/github.md` と `.agents/skills/github-workflow/SKILL.md`。
- 共有 GitHub Project #3（`https://github.com/users/dooochi8/projects/3`）は実装進捗の正本にしない。新規の実装イシューを Project #3 に追加しない。
- コード、差分、レビュー、リリース履歴は Git / GitHub `dooochi8/minori_v2`。
- 仕様、設計判断、検証手順はこのリポジトリの `docs/`。現行の要件基準点は `docs/requirements/v0.7/`。`v0.6/` は不変の過去基準点。
- ブログ記事制作の Issue はこのリポジトリの対象外。記事は `dooochi8/dooochi-blog` の GitHub Issues（1記事1Issue）。
- 新しい個人の日常タスクは Notion に追加する。個人の日常タスクの正本は Notion とする。
- 個人の日記と個人の調査メモは Obsidian の life vault に置く。`life` リポジトリは対象外。
- 既存のタスクは今の場所に残す。移行と削除はしない。ほかの場所へ写さない。置き場の変更を理由にcloseしない。既存の GitHub Issue は自動で移さない。消さない。追跡先の変更を理由にcloseしない。新規の実装 GitHub Issue は作らない。
- 仕事のタスクも Notion を正本とし、会社のアカウントで管理する。個人の GitHub へは写さない。

## 実装イシュー

- 実装・修正を伴う依頼は、同じ成果の既存 Linear イシューを確認する。なければ作業開始前に機能・成果単位で起票する。手順は `docs/linear.md`。
- 説明、相談、読み取りだけのレビュー、変更を伴わない診断では自動起票しない。
- Phase 0は親イシュー、子イシュー、依存で計画を表し、関連要件IDとTest IDを記載する。2026-10-28時点の旧HIRANO番号の GitHub 移行先は `docs/github-issue-map.json`。対応表は履歴であり、新規の実装 GitHub Issue の作成先ではない。
- 終了時に変更内容、検証結果、未解決事項、成果物を同じ Linear イシューへ記録し、読み戻す。
- 2026-10-28の移行管理は GitHub Issue #207。その記録は履歴として残す。2026-11-10の決定で、実装イシューの正本は Linear に戻した。

PR、CI、レビュー（Thermos を含む）、マージの手順は `docs/github.md` と `.agents/skills/github-workflow/SKILL.md`。

## Repository skills

- 通常の開発は `.agents/skills/poteto-mode/SKILL.md` を標準入口とし、依頼に合うplaybookだけを選ぶ。既存の `dev-base` も同じ入口へ接続する。相談・読み取りレビューでは書込へ進まない。
- pstackの原文より、このファイルとユーザー・実行環境の上位指示を優先する。原文の固定モデル・専用agent・自動マージ例は、その環境での利用可否や操作許可を意味しない。移植範囲と制限は `docs/pstack-adoption.md`。
- スキルの正本は `.agents/skills/<name>/`。Claude側の `.claude/skills/<name>` は正本への相対リンクであり、二重編集しない。
- 一覧と使い分けは `docs/skills.md`、組み合わせ方は `docs/workflows.md` を参照し、必要なスキルだけ読む。
- 技術設計は `plan-eng-review`、画面・導線は `plan-design-review`、UIの実装品質は `emil-design-eng`、コードの文書化は `smart-docs` を使い分ける。
- 依存・連携・共通機能の導入前は `search-first`。認証・認可・外部入力・秘密情報・決済の変更は `security-review` で該当する境界を確認する。
- スキルの汎用例より、このファイルと既存の要件・開発ルールを優先する。実装イシューは `docs/linear.md`、PR・CI・レビュー・マージは `github-workflow` に従う。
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
- コミットは Conventional Commits を基本にし、関連する Linear イシュー IDを含める。例: `feat: add onboarding flow (HIRANO-123)`。
- PRに対応する Linear イシュー ID（例 `HIRANO-123`）を書き、目的、変更内容、検証結果、画面変更、残課題を記載する。
- Linear は、PR タイトルにイシュー ID がある PR がマージされると、GitHub 連携で自動的に Done になる。PR がイシューの完了条件をすべて満たすときだけ、タイトルに `(HIRANO-123)` を書く。実環境確認や人の受入など、PR の外に完了条件が残るときは、タイトルに ID を入れず（ブランチ名は `codex/issue-123-…` のままでよい。Linear が結び付ける `hirano-123` の形はブランチ名に入れない）、本文に `Part of HIRANO-123` と書く。この書き方ならマージしても状態は変わらない。どちらの場合も、マージ後に同じイシューの状態を読み戻す。
- 既存の GitHub Issue に触れる PR は、受入完了まで `Refs #N` を使い、自動closeキーワードを使わない。PR のマージで既存 GitHub Issue を close しない。
- 初期セットアップ以外で `main` へ直接pushしない。GitHub Free・追加予算0を維持し、既存のmerge・deploy・実費利用の承認条件は変更しない。

## Implementation and verification

- アプリの技術スタックは未確定。決定後に `README.md` と `docs/development.md` のコマンドを更新する。
- 既存コード、設定、テストを先に読み、依頼範囲外の整理を追加しない。
- 秘密情報をコミットしない。`.env` は無視し、共有が必要なキー名だけ `.env.example` に置く。
- 認証は既存のGitHub認証を使い、token等の秘密情報をリポジトリへ保存しない。
- 変更に応じたテスト、lint、build、手動確認を実施する。使える検証が未整備なら、その事実と手動確認内容をPRと対応する Linear イシューへ残す。
- GUIや外部サービスを変更した場合は、対象URL・ID・範囲を確認し、操作後に同じ対象を再取得して照合する。

## エージェント行動規範（ハーネス）

コードベースの清潔さと決定論的な検証を最優先する。動くだけのコードで完了にしない。守らせたい内容は、この文書に文を足さず、lint・型・`harness.config.json` のルールへ移す。設計の正本は dev-base の `docs/harness.md`。

1. **根本原因を直す。** 既存の古いパターンや技術的負債を真似しない。タイマーでのタイミング調整、不透明なフラグ、`any`・強制アサーション・型抑制でエラーを黙らせない。設計の不一致はデータフローや構造から直す。コードコメントは原則書かない。とくにその場しのぎを正当化するコメント（「後で直す」「タイミング問題の回避」等）は書かない。意図は名前と型で、制約はlint・型・テストで表す（`code-comment` ルールが新しいコメントを拒否する）。
2. **決定論的制約を守る。** 型・コンパイラ・lint・ディレクトリ境界を迂回せず、レイヤー間の不正なimportをしない。誤用しやすいAPI（生の `useEffect`、タイマー等）は直接使わず、`apps/client/app/platform/`（API側は `apps/api/src/platform/`） の名前付き抽象を使う。package間の依存は `pnpm check:boundaries` が拒否する。
3. **検証を主作業にする。** 変更後に `pnpm verify` を自分で実行し、出力を根拠に報告する。UIや挙動の変更は、検証ログ・スクリーンショット・操作手順を人間向けに示す。エッジケースと異常系はテストで示す。
4. **ミスをルールにする。** エージェントが誤用しやすいパターンや繰り返すミスに気づいたら、自然言語の注意書きではなく、lintルール・型制約・`harness.config.json` のルールで機械的に防ぐ案を人間に提案する。同じレビュー指摘が2回目になったら、`mistake-to-rule` スキルでルールにする。

`harness-baseline.json` は既存違反の上限であり、増やさない。違反を直したら `node scripts/harness-check.mjs --prune` で上限を下げる。新しい違反をbaselineへ足して通さない。

## inner 実行（kashira ループ）

kashira（outer）が fire して起動された実行では、返事を PR 本文と Linear のコメント・ラベルだけで返す。中継サーバーはない。kashira の読み方は [docs/harness/inner-outer-loop.md](docs/harness/inner-outer-loop.md)。

- 開始時に、Linear イシューへ `inner:working` を付ける。ほかの `inner:*` が付いていれば外す。
- draft PR を出したら `inner:review` に付け替え、定型コメントを1件書く。止まるときは `inner:blocked` に付け替え、同じ形式のコメントを書く。再 fire で再開したら `inner:working` に戻す。
- Linear で触るのはコメントと `inner:*` ラベルだけ。状態・担当・親は変えない。
- 定型コメントは、先頭行を `inner-report v1` とし、次のキーを固定の順で書く。値を持たないキーは `なし` と書く。

```text
inner-report v1
issue: HIRANO-123
status: review | blocked
pr: #N <URL>
head: <コミットSHA>
verify: exit=<終了コード> tests=<件数> (CI=true pnpm verify)
blocked: なし | <理由を1行>
next: <kashira に期待すること>
```

- 実行していない検査は `verify: 未実行 (<理由>)` と書く。成功として書かない。
- 書いたあと、コメントとラベルを読み戻す。

## Emilスキルの使い分け

全13本の用途と呼び出しは `docs/emil-skills.md`。Webの動きは `animate`、Expoは `animate-expo`、モバイルWebは `mobile-native`、Swiftは `write-swift`。レビューや改善計画の依頼だけで実装へ進めない。
