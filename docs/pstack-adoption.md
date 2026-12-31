# minori_v2のpstack標準開発環境

HIRANO-427。導入時は `poteto-mode` をすべての開発の入口にしていた。2026-12-31（HIRANO-935、所有者の決定）から、通常の開発は [依頼の共通手順](harness/request-procedure.md) で直接進め、pstackのスキルは必要なものだけを単独で呼ぶ。`poteto-mode` を使う場面は [AGENTS.md](../AGENTS.md) の「進め方」にある。

## 固定した移植元

- pstack-claude [michael-denyer/pstack-claude](https://github.com/michael-denyer/pstack-claude)、version `0.9.188`、commit `843f044e93e711ab78a4dbbf617570ca0873f676`。2026-12-16 JST に上流から直接取り込んだ。
- 初回（HIRANO-427、2026-10-03 JST）は dev-base [PR #5](https://github.com/dooochi8/dev-base/pull/5) 経由で version `0.9.63`（commit `b1f7a460cc52eecc2d913313a307d6e22bb440ff`）を移植した。この節より下の「作業記録と検証の限界」はその当時の記録。
- 元の作者はLauren Tan、移植と追加はMichael Denyer、cursor-team-kit由来部分とthermos由来部分はCursor。
- [MIT](third-party/pstack-claude/LICENSE)、[cursor-team-kitのMIT](third-party/pstack-claude/LICENSE-cursor-team-kit)、[thermosのMIT](third-party/pstack-claude/LICENSE-thermos)、[NOTICE](third-party/pstack-claude/NOTICE.md)、[技能別の出典](third-party/pstack-claude/NOTICE-skills.md)。

69スキル・22playbook・716原文ファイル（plugin agent定義4件を含む）と146ライセンス等を保持する。[manifest](pstack-manifest.json) と信頼アンカー [upstream-manifest.json](third-party/pstack-claude/upstream-manifest.json) は `scripts/import_pstack.py` が上流の固定commitから生成する。日本語入口と実行対応は移植部分。

### 0.9.188への更新（2026-12-16、HIRANO-726）

- 0.9.186から0.9.188までを固定commit `843f044e93e711ab78a4dbbf617570ca0873f676` から取り込んだ。上流の `CHANGES.md` に壊れる変更の記載はない。挙動が変わるOMPの `poteto-agent` 呼び出しの拒否は、取り込まないOMP拡張の側の変更。上流のそれ以外の変更（OpenCodeの振り分け、Piのタブ、アイコン、TLA+のCI）もスキルの外で、取り込み対象外。
- 新しいスキルはない。ライセンス本文3件とNOTICE・技能別の出典は変更なし。
- 原文の追加は2ファイル（`poteto-mode/references/orca-seats.md`、`statechart/scripts/test/lean-case-tag-port.test.ts`）、変更は6ファイル（`omp-tools.md` のOMPのモデル指定、`statechart` のLean補助スクリプト3件と試験2件）。消えた原文はない。実行権限のあるファイルは前回と同じ8件で、`EXECUTABLES` は変えていない。
- `orca-seats.md` は上流のSessionStart hookからだけ読まれるOrca連携の手順で、hookを登録しないこの移植では適用しない。[実行対応](../.agents/skills/poteto-mode/references/runtime.md) にそう書いた。Orca連携の設定はしていない。
- `statechart` のLean修正（中断時に子プロセスまで止める、`toString` のような名前のケースタグの崩れ、`valueOf` のような名前のtoolchain指定の拒否）は原文のまま入る。Lean・bun依存は引き続き導入していない。追加の試験は、oxlintが読む既存の `.eslintignore` の除外範囲に入る。

### 0.9.185への更新（2026-12-11、HIRANO-631）

- 0.9.163から0.9.185までを固定commit `9f54600a9446925935fd23ce4454272769a2b9d2` から取り込んだ。上流のリリースに壊れる変更の記載はない。
- 追加した1スキル: `no-prose`。日本語入口を追加した。上流のNOTICEにも同スキルの出典行が加わった。ライセンス本文3件は変更なし。
- 原文の追加は104ファイル（`no-prose` の原文、`statechart` のLean証明図の補助スクリプトと試験資料、`watch-pr` の再生試験等、`reflect/scripts/index-transcript.mjs`、Vibe・Freehand向けの対応表）。消えた原文はない。実行権限のあるファイルは前回と同じ8件で、`EXECUTABLES` は変えていない。
- `cloud-session-pr-reads.md` に、`gh pr create` が拒否されたときにpushしてRESTでPRを開く手順が入った。[実行対応](../.agents/skills/poteto-mode/references/runtime.md) の既存の参照から読める。
- `statechart` のLean・bun依存と `watch-pr` の再生試験の依存は導入していない。Lean補助スクリプトと再生試験は既存の `.eslintignore` の除外範囲に入る。`reflect/scripts/index-transcript.mjs` は除外範囲の外でoxlintの対象だが、違反はない。
- 上流の入口の説明が変わった `statechart`（Lean 4の証明検査を追加）と `benchmark-checklist`（他者が測った数値を伝える時を追加）は、日本語入口の説明も合わせた。
- `scripts/import_pstack.py` が書く各スキルの `UPSTREAM.md` は、上流に付属資料がないスキル（`no-prose` や原則群など）では「付属資料・スクリプトも保持し」と書かないようにした。

### 0.9.163への更新（2026-12-02）

- 追加した14スキル: `benchmark-checklist`、`correct`、`create-formal-verification-skill`、`in-your-own-words`、`ketchup`、`ketchup-video`、`maintain-formal-verification-skill`、`poteto-help`、`principle-explain-the-number`、`reframe`、`sharpen`、`statechart`、`thermo-nuclear-review`、`thermos`。日本語入口を追加した。
- 上流で消えた原文（`orchestrate` playbook、`orch/`、`check-plan.mjs`、architect・how・interrogate・whyの旧references等）は削除した。既存スキルの日本語入口はそのまま使える。
- 上流のplugin agent定義（`poteto-agent`、`comment-sicko`、thermo-nuclear系2件）を `.agents/skills/poteto-mode/references/plugin-agents/` に原文で保持した。専用タイプとしては登録せず、[実行対応](../.agents/skills/poteto-mode/references/runtime.md) で通常エージェントへの読み替えを定める。kashira の Thermos レビューと同じ手順を `thermos` で手元でも実行できる。
- 上流の新しい原文 `poteto-mode/worker.md`（エージェント起動時に最初に読ませる）と、クラウドセッションでのPR読取手順 `cloud-session-pr-reads.md` を実行対応から参照した。
- `statechart` の補助スクリプト（bun・Java TLC）は原文を保持するが、依存は導入していない。アプリlintから分離した。
- 信頼アンカーは dev-base のmanifestではなく、上流から直接生成した `upstream-manifest.json`。`check_pstack.py` の `SOURCE_DIGEST` と `EXECUTABLES` は生成時の出力を見て手で更新する（生成器だけで信頼アンカーを書き換えない）。
- `check-playbooks.mjs` は上流でプロジェクト側の `.agents/playbooks` を検査する形に変わった。minori_v2には該当がないため「No project playbooks to check」で終了コード0になる。

### 更新手順

```bash
git clone https://github.com/michael-denyer/pstack-claude /tmp/pstack-claude
python3 scripts/import_pstack.py /tmp/pstack-claude <commit>
bash scripts/sync-skills.sh
python3 scripts/check_pstack.py
```

上流に新しいスキルがある場合、生成器は日本語入口 `.agents/skills/<name>/SKILL.md` がないと止まる。入口を書いてから再実行する。出力された `SOURCE_DIGEST` と `EXECUTABLES` を差分レビューの上で `scripts/check_pstack.py` に反映し、`tests/pstack.test.mjs` と `tests/skills.test.mjs` の件数を更新する。

## minori固有の判断

| 対象 | 採用する構成 |
|---|---|
| 正本とClaude | `.agents/skills/<name>/` 正本、`.claude/skills/<name>` は相対リンク（`.cursor/skills` の扱いは [スキル一覧](skills.md#配置と検査)）。dev-baseのトップレベル正本・生成コピー方式は移植しない |
| 開発の入口 | [AGENTS.md](../AGENTS.md) の「進め方」。[poteto-mode](../.agents/skills/poteto-mode/SKILL.md) は、そこに書いた場面でだけ使う |
| 既存スキル | 33本のうち `tdd` だけpstack入口へ切替。旧minori入口は `tdd/references/legacy-minori-v2.md` に履歴として保持。0.9.188更新後はpstack69本と既存35本（HIRANO-547 の `fuzz-release` を含む）で計104本 |
| 追跡 | 実装イシューは Linear プロジェクト minori_v2。PR・CI・レビュー・マージは GitHub で、native gh に `--repo dooochi8/minori_v2` を付ける。共有 GitHub Project #3 は実装進捗の正本にしない。読み取りだけでは起票せず、既存 Issue を自動削除しない |
| 検証・設計・UI | 既存verify・ECC・Emil・要件v0.6を保持。明示呼び出し専用スキルの条件も維持 |
| モデルと担当 | セッションのモデル・推論量とユーザーの指定を優先。専用plugin agentは未登録。許可された通常担当へ所有範囲を渡す |
| 個人設定 | `.pstack-models.md` はGit管理外。依頼がある場合だけ対象プロジェクトへ設定し、dev-baseの個人設定・認証情報・履歴をコピーしない |
| 対象外 | native plugin/hooks（plugin agent定義は原文だけ保持）、Codex slash stub、Pi拡張、グローバル設定、project-start、新規アプリ機能、依存変更、merge/deploy |

上流原文を読む前に [実行対応](../.agents/skills/poteto-mode/references/runtime.md) を適用する。原文のツール名、モデル名、外部書込、自動マージ例は権限や利用可能性の保証ではない。

## 実行依存

スキル・参照の導入と、全補助スクリプトの実行環境は別。

| 対象 | 必要なもの |
|---|---|
| 同期・ハッシュ・配置の検査 | Bash、Python 3、Node.js。既存pnpm test/CIからも完全性検査と隔離試験を実行 |
| check-playbooks等のmjs | Node.jsと対象のローカルデータ |
| watch-pr / ship-pr / statechart等のTypeScript | bun（statechartはJava TLCも）。実PR操作にはgh認証、上流のstack操作にはgt等 |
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

同期は不足リンクだけを作り、衝突を上書きしない。Pythonの完全性検査は原文・ライセンスの改変、参照切れ、範囲外のmanifest、Claudeリンクの欠落・不正を検出する。固定元のmanifestを別のハッシュ付きアンカーとして保持し、原文と移植先manifestの同時変更、未登録ファイル、実行権限の変更も拒否する。入口からの原文・runtimeへの参照と、runtimeからのAGENTS・GitHub・verify・[長い作業の再開](workflows.md#長い作業の再開)への参照は必須。再開への参照は、リンク先がチェックアウト内の通常ファイルで、その見出しがコードブロックやコメントの外にあることまで確かめる。

これはファイルと参照構造の検査であり、指示の意味や実際の挙動を保証するものではない。アンカーや検査コード自体の更新にも差分レビューが必要。固定原文の補助スクリプト（poteto-mode・statechart）を `.eslintignore` でアプリlintから分離し、原文ハッシュで検査する。アプリのlintと既存必須検査は維持する。依存物・認証情報をskillsへコピーしない。

更新は新しい固定commitの原文・付属資料・依存・NOTICEを比較してから行う。原文やテストを弱めたり、manifestのハッシュだけを変更したりして合格にしない。日本語入口・runtime・同期・シナリオも確認する。更新生成器・全ランタイムを導入したとは扱わない。

## 作業記録と検証の限界（HIRANO-427当時、0.9.63）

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
