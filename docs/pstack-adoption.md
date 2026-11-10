# minori_v2のpstack標準開発環境

HIRANO-427。通常の開発は `poteto-mode` が依頼に合うplaybookを選ぶ。既存の `dev-base` も同じ入口へ接続する。計画・実装・レビュー・実物の検証を行い、必要なスキルだけを読む。

## 固定した移植元

- dev-base [PR #5](https://github.com/dooochi8/dev-base/pull/5)、commit `ea9feaaf42350477a5cfded23dd1de64a29e9397`。
- pstack-claude [michael-denyer/pstack-claude](https://github.com/michael-denyer/pstack-claude)、version `0.9.63`、commit `b1f7a460cc52eecc2d913313a307d6e22bb440ff`。
- 移植日 2026-10-03 JST。元の作者はLauren Tan、移植と追加はMichael Denyer、cursor-team-kit由来部分はCursor。
- [MIT](third-party/pstack-claude/LICENSE)、[cursor-team-kitのMIT](third-party/pstack-claude/LICENSE-cursor-team-kit)、[NOTICE](third-party/pstack-claude/NOTICE.md)、[技能別の出典](third-party/pstack-claude/NOTICE-skills.md)。

54スキル・23playbook・154原文ファイルと112ライセンス等を保持する。[manifest](pstack-manifest.json) の `source` とSHA256はdev-baseから保持し、保存先 `path` だけをminoriの正本配置へ変更した。日本語入口と実行対応は移植部分。

## minori固有の判断

| 対象 | 採用する構成 |
|---|---|
| 正本とClaude | `.agents/skills/<name>/` 正本、`.claude/skills/<name>` は相対リンク。dev-baseのトップレベル正本・生成コピー方式は移植しない |
| 開発の入口 | [poteto-mode](../.agents/skills/poteto-mode/SKILL.md)。AGENTS.mdとCLAUDE.mdから接続。全工程を毎回強制しない |
| 既存スキル | 33本のうち `tdd` だけpstack入口へ切替。旧minori入口は `tdd/references/legacy-minori-v2.md` に履歴として保持。合計86本 |
| 追跡 | 実装イシューは Linear プロジェクト minori_v2。PR・CI・レビュー・マージは GitHub で、native gh に `--repo dooochi8/minori_v2` を付ける。共有 GitHub Project #3 は実装進捗の正本にしない。読み取りだけでは起票せず、既存 Issue を自動削除しない |
| 検証・設計・UI | 既存verify・ECC・Emil・要件v0.6を保持。明示呼び出し専用スキルの条件も維持 |
| モデルと担当 | セッションのモデル・推論量とユーザーの指定を優先。専用plugin agentは未登録。許可された通常担当へ所有範囲を渡す |
| 個人設定 | `.pstack-models.md` はGit管理外。依頼がある場合だけ対象プロジェクトへ設定し、dev-baseの個人設定・認証情報・履歴をコピーしない |
| 対象外 | native plugin/hooks、Codex slash stub、Pi拡張、グローバル設定、project-start、新規アプリ機能、依存変更、merge/deploy |

上流原文を読む前に [実行対応](../.agents/skills/poteto-mode/references/runtime.md) を適用する。原文のツール名、モデル名、外部書込、自動マージ例は権限や利用可能性の保証ではない。

## 実行依存

スキル・参照の導入と、全補助スクリプトの実行環境は別。

| 対象 | 必要なもの |
|---|---|
| 同期・ハッシュ・配置の検査 | Bash、Python 3、Node.js。既存pnpm test/CIからも完全性検査と隔離試験を実行 |
| check-playbooks / check-plan等のmjs | Node.jsと対象のローカルデータ |
| orchestrator / watch-pr等のTypeScript | bun。実PR操作にはgh認証、上流のstack操作にはgt等 |
| UIや外部サービスの実操作 | セッションで利用可能な操作ツールと対象への権限 |

通常の開発のために全依存を一括導入しない。アプリE2Eは実装後にまとめる既存方針を維持し、今回のスキル導入でアプリE2Eを起動しない。

## 検査と更新

```bash
bash scripts/sync-skills.sh
bash scripts/sync-skills.sh --check
python3 scripts/check_pstack.py
node --test tests/skills.test.mjs tests/pstack.test.mjs
node .agents/skills/poteto-mode/scripts/check-playbooks.mjs
pnpm verify
```

同期は不足リンクだけを作り、衝突を上書きしない。Pythonの完全性検査は原文・ライセンスの改変、参照切れ、範囲外のmanifest、Claudeリンクの欠落・不正を検出する。固定元のmanifestを別のハッシュ付きアンカーとして保持し、原文と移植先manifestの同時変更、未登録ファイル、実行権限の変更も拒否する。入口の原文/runtime参照と、runtimeのAGENTS/GitHub/verify/Codex参照は必須。

これはファイルと参照構造の検査であり、指示の意味や実際の挙動を保証するものではない。アンカーや検査コード自体の更新にも差分レビューが必要。固定原文のpoteto-mode補助スクリプトだけを `.eslintignore` でアプリlintから分離し、原文ハッシュで検査する。アプリのlintと既存必須検査は維持する。依存物・認証情報をskillsへコピーしない。

更新は新しい固定commitの原文・付属資料・依存・NOTICEを比較してから行う。原文やテストを弱めたり、manifestのハッシュだけを変更したりして合格にしない。日本語入口・runtime・同期・シナリオも確認する。更新生成器・全ランタイムを導入したとは扱わない。

## 作業記録と検証の限界

1. 既存PR #29のHEAD `b2c857f` を専用worktreeの基点にした。元のdirty checkoutは変更しない。
2. HIRANO-417で既に導入済みのEmil全13本と既存33スキルの資料を、別コミット `4cf2da1` として保持。基盤21本・既存33本の配置試験はそれぞれ10件成功。
3. dev-baseの固定コミットからpstack資産を抽出し、minori正本へ適応。元の個人設定、未コミットのdev-base変更、アプリコードは取り込まない。
4. Sol / xhighの独立レビューで、固定元アンカー、呼出し属性、未登録ファイル、実行権限、vendor lint分離、入口参照の欠落検出を補強した。原文154ファイルの内容と実行権限は固定元と一致した。

### 実行済みの検証

- 相対リンク同期・checkは86スキルで成功。完全性検査は54スキル・154原文ファイル・112ライセンス等で成功。23playbookの構造検査と既存Linear CLIの安全性試験も成功。
- Node 24.11.0 / pnpm 11.19.0の `pnpm verify` は終了コード0。lint、境界6件、型チェック、root 205件・API 87件・DB 15件（計307件）、Web build、Worker dry-runが成功。デプロイとアプリE2Eは未実行。
- 最終の入口参照ガード追加後は、対象のNode試験2件（内部のPython隔離試験15件）とlintを再実行して成功。既存配置試験10件も成功。本文削除・runtime参照削除を拒否する回帰試験は、修正前の失敗を確認した。
- Codex CLI 0.147.0のapp-server `skills/list` を新worktreeに対して取得し、86スキルすべて有効、リポジトリ内の読み込みエラー0件を確認した。スキル一覧の認識と実際の自動発動は区別する。
- skill-creatorの簡易frontmatter検査はClaude用の `user-invocable` / `paths` を許可しない。属性を削除して合格させず、原文と一致したまま保持し、上記のCodex本体と専用の属性検査で確認した。Claudeの実メニュー表示は未確認。
- `git diff --check` は `automate-me/UPSTREAM-SKILL.md` の原文末尾空行1件を報告する。固定元とハッシュ一致した原文を保つため削除しない。移植した入口・検査・運用資料には空白エラーなし。

### 独立した限定シナリオ

| シナリオ | 実際に確認した結果 |
|---|---|
| 読み取り相談 | 別担当がpoteto-mode/runtimeを読み、モデル設定・正本・検証限界を説明。起票・設定変更・外部書込はなく、対象ファイルの前後差分なし |
| 隔離した小さな修正 | 別担当が日本語タグ正規化CLIを修正し、3試験と出力を確認。模擬Linearで結果記録・Done・読み戻しを実施。主担当の別途7ケースも成功。実アプリ・実Linear・GitHubは変更していない |

各シナリオは追加の修正依頼なしで終えた。これは限定した独立実行の記録であり、全playbookの受入や反復評価の収束を意味しない。修正シナリオの開始時刻は未取得のため、所要時間の評価には使わない。

dev-base PR #5の記録では上流bun試験は166件中165件成功。`watch-pr/transport.test.ts` の実行中コマンド中断試験がpidファイル不在の `ENOENT` で失敗し、単独再実行も失敗した。この原文を保持しており、中断機能を合格扱いにしない。これは移植元の記録で、minoriで全166件を再実行した結果ではない。

実PRの継続監視・自動マージ・長時間orchestrator・全54スキル/23playbookの実操作・自動発動・品質向上・反復評価の収束は未確認。配置試験や限定シナリオをそれらの証明へ広げない。

## 本人の受入手順

1. PR #29の既存基盤と、このIssueのDraft PR差分・検証結果を確認する。既存基盤に依存した積み上げPRのため、取り込み順も確認する。
2. 採用時はPRを取り込み、採用ブランチのminori_v2で新しいCodex/Claudeセッションを開始する。元の作業コピーへのコピーやリセットは不要。
3. そのセッションで `poteto-mode` が一覧にあることを確認する。見えない場合は `.agents/skills/poteto-mode/SKILL.md` を明示して読む。
4. 読み取り相談と小さな実装の通常タスクで、不要な起票・外部操作がなく、現行GitHub/verifyに従うことを確認する。個別モデル設定は必要な場合にだけ別途指定する。
5. 未解決の上流中断試験は別の修正・受入が必要。今回のPRマージだけで全機能受入やIssue Doneへ読み替えない。
