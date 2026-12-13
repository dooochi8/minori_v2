# PR・CI・レビュー・マージ

PR、CI、レビュー（Thermos を含む）、マージは GitHub `dooochi8/minori_v2` です。実装イシューの正本は Linear です。手順は [Linear](linear.md)、方針は [リポジトリルール](../AGENTS.md#sources-of-truth)。

実行手順の入口は [github-workflow](../.agents/skills/github-workflow/SKILL.md)。既存認証の native `gh` を使い、Issue/PR操作では `--repo dooochi8/minori_v2` を明示します。本文は UTF-8 ファイルへ書き `--body-file` で渡します。新しい wrapper や API は追加しません。

個人の日常タスクと仕事のタスクは Notion を正本とし、新しい個人の日常タスクも Notion に追加します。日記、調査メモ、アカウントの分離と既存記録の扱いはリポジトリルールを参照します。ブログ記事制作の Issue はこのリポジトリの対象外です。`life` リポジトリは対象外です。

共有 GitHub Project #3（https://github.com/users/dooochi8/projects/3）は実装進捗の正本にしない。新規の実装イシューを Project #3 に追加しない。`life`、`dooochi-blog`、`minori_v2` の新規開発 Issue を、この Project の進捗として扱いません。

```bash
gh pr list --repo dooochi8/minori_v2 --state open --limit 50
gh pr view 213 --repo dooochi8/minori_v2 --comments
gh pr create --repo dooochi8/minori_v2 --title "成果" --body-file /tmp/minori-pr.md
gh pr diff 213 --repo dooochi8/minori_v2
gh issue view 207 --repo dooochi8/minori_v2 --comments
```

上の一覧にある issue view は、2026-10-28 の移行管理記録（#207）を読む例です。新規の実装 GitHub Issue は作らない。issue create は使わない。

PR本文には対応する Linear イシュー ID（例 `HIRANO-123`）を書きます。既存の GitHub Issue に触れるときは、受入完了まで `Refs #N` とし、`Closes` / `Fixes` / `Resolves` を使いません。PR のマージで既存 GitHub Issue を close しません。Linear は、タイトルにイシュー ID がある PR のマージで自動的に Done になります。PR の外に完了条件が残るときは、タイトルに ID を入れず、本文に `Part of HIRANO-123` と書きます。詳しくは [Linear手順](linear.md)。

書込の前に対象を読み、書いたあと同じ対象を読み戻します。結果が不明なら現在値を調べ、反映済みの操作を盲目的に再試行しない。上限や権限エラーで取得できない情報を「なし」にしません。

## CI

`.github/workflows/ci.yml` は PR で動く。draft の間は何も動かない。Actions の分数を抑えるため、重いジョブ（API tests の3分割、DB tests、Drive scenarios）は常には動かさない（HIRANO-650）。

| ジョブ | 動くとき |
|---|---|
| Plan heavy jobs | draft でない PR の毎回。マージコミットの差分とイベントから、重いジョブを `none`（文書だけで要らない）、`deferred`（要るが今回は動かさない）、`run`（動かす）のどれにするかを決める（`scripts/ci-plan.mjs`） |
| Lint, typecheck, root tests, and build | draft でない PR の毎回。途中の検査が落ちても残りの検査の結果を出す |
| API tests (1〜3/3)、DB tests、Drive scenarios | 重いジョブが要り、かつ ready_for_review のときか、PR に `full-ci` ラベルが付いているとき |
| CI result | draft でない PR の毎回。マージの判定に使う唯一のチェック |

- 「CI 緑」は、最新のコミットで `CI result` が成功していることを指す。重いジョブが要るのに動いていないとき、`CI result` は `full-ci` ラベルを求めて失敗する。軽いジョブだけでは緑にならない。
- 途中の push では軽いジョブだけが動き、`CI result` は赤になる。マージの前に `full-ci` ラベルを付けると、そのコミットで重いジョブが動く。ラベルを付けたあとの push では、重いジョブが要る変更なら毎回重いジョブも動く。draft を外したときも一度動く。最初から draft でなく作った PR も、マージの前にラベルが要る。
- 文書だけの変更（`docs/` とリポジトリ直下の `.md`。ただし `docs/harness/`、`.agents/`、`.claude/` は重いジョブが読むので除く）では重いジョブは要らず、軽いジョブが成功すれば `CI result` は緑になる。`.md` を読むハーネスの検査と Root tests は軽いジョブで毎回動く。
- `paths-ignore` は使わない。文書だけの PR で `CI result` そのものが作られず、必須チェックにしたときに Pending のまま残るうえ、`.md` を読む検査も外れるため。
- `CI result` が `full-ci` ラベルを求めて失敗しているだけなら、コードを直さずラベルを付ける。
- `full-ci` 以外のラベルを付けても CI は1回走る（進行中の実行は取り消さない）。`full-ci` が付いている PR では重いジョブも走り直す。このイベントでジョブを skip しないのは、skip した `CI result` が同じコミットの最新の結果として残り、必須チェックでは合格として扱われるため。
- 重いジョブが読む文書は、重いジョブの試験・アプリ・設定・入口スクリプトから `docs/` を参照する文字列を拾う試験（`tests/ci-plan.test.mjs`）で、文書扱いから外れていることを確かめる。拾えるのは `docs/` を含む文字列だけで、パスを組み立てて読む場合やリポジトリ直下の `.md` を読む場合は拾えない。そのときは `HEAVY_READ_PREFIXES` に足す。
- 判定は PR 側の `scripts/ci-plan.mjs` と `.github/workflows/ci.yml` で決まる。この2つを変える PR は、レビューで判定の条件が弱まっていないかを確かめる。
- main にブランチ保護と ruleset は設定されていない（2026-12-12 JST に `GET branches/main` で `protected: false`、`GET rulesets` で `[]` を確認）。必須チェックを設定するなら `CI result` だけを指定すれば足りる。設定の変更は人間が決める。

## レビュー

PR を出したら、マージの前に次の2つのレビューを行う。指摘は Low・Nit も含めてすべて根拠と照合する。採用したものは同じブランチの追加コミットで直し、採らないものは理由を残す。指摘と対応は PR 本文かコメントに書く。PR に付いた Thermos 等のレビュー指摘も同じ扱いで確認する。

1. [thermos](../.agents/skills/thermos/SKILL.md) の自己レビュー（thermo-nuclear-review と code-quality の2観点）。
2. Agent ツールで `model` に `opus` を指定したサブエージェント（Opus 5.5）のレビュー。差分、対応する Linear イシューの受け入れ条件と「対象外」、関係する規約を渡し、読み取りだけで指摘を返させる。`opus` の指定は所有者の指定（2026-12-03、HIRANO-568）で、[実行対応](../.agents/skills/poteto-mode/references/runtime.md) の「モデルを固定しない」の例外にあたる。Agent ツールで `opus` を指定できない環境（Codex など）では、別のモデルで代わりにせず、未実施として PR と Linear イシューに書く。

どちらもエージェントの実行であり、人間のレビューの代わりには数えない。セッションと同じモデルなら同一モデルの独立レビューとして報告し、別モデルのレビューとは呼ばない。マージの承認条件はこの節では変えない。Codex（chatgpt-codex-connector）のレビューは 2026-12-02 の解約で終わったので待たない。PR に Codex の失敗や上限の自動コメントが付いても、レビューの結果として扱わない。

## 検証成果物

PR本文の「検証成果物」に、エージェントや作成者が実際に動かして得た結果を置く。レビュアーはコードより先にここを見て、気になった箇所だけ差分を読む。形は [PRテンプレート](../.github/PULL_REQUEST_TEMPLATE.md) と同じで、該当しない項目は「なし（理由）」と書く。実行していない検査を成功として書かない。

| 成果物 | いつ付けるか | 形 | 置き場所 |
|---|---|---|---|
| テスト結果 | すべての PR | 実行したコマンド、終了コード、テスト件数。失敗は失敗した検査名と要点 | PR本文 |
| 操作手順と結果 | 画面・API・利用者の操作に関わる PR | 機能マップの画面ID・要素名で書いた操作・期待・結果の表。`pnpm drive run` の `summary.md` の表をそのまま使ってよい。run ID とコミットを添える | PR本文 |
| スクリーンショット | 画面を変える PR | 変更前と後。幅 1280 と 320 を基本に、変更に関係する状態（空・読込中・失敗・権限不足）を足す | PRコメントまたは本文への画像添付 |
| 状態遷移図 | 状態・画面遷移・非同期の順序を変える PR | Mermaid の `stateDiagram-v2` か `flowchart`。正本が `docs/` にあるならリンクし、差分だけ本文に描く | PR本文、正本は `docs/` |
| 操作動画 | 画面を変える PR | 操作の流れが分かる短い動画 | PRコメントまたは本文への添付 |

- 画面や操作の名前は [機能マップ](harness/feature-map.md) の語彙を使う。「右上のボタン」のような位置での説明は使わない。
- ランタイム検証の証跡は `.artifacts/verify-app/<run>/evidence/` に出る。手順は [ランタイム検証](../.agents/skills/verify/references/runtime.md)。
- 「検証成果物」の下書きは `pnpm drive report --verify-log <pnpm verify のログ> --verify-exit <終了コード>` で作れる。直近の run の操作表、スクリーンショットのパスの一覧、`pnpm verify` の検査ごとの結果とテスト件数、`origin/main` からの差分で追加・変更・削除したテストのファイルと名前を、この節の形で出す。比較の起点は `--base <ref>` で変えられる。作成者の判断が要る項目（未対応の入口、チェック欄）は手で埋める。手順は [ランタイム検証の Report](../.agents/skills/verify/references/runtime.md#report)。
- 動画は Git に入れない。スクリーンショットと証跡ファイルも、PRの説明のためだけには Git に入れない。`.artifacts/` は無視設定済み。長く参照する仕様・受入の記録として残す画像だけを、対応するイシューの記録として `docs/` に置く。
- GitHub の画像添付はブラウザ操作が必要。添付できない環境のエージェントは、`summary.md` の表とアクセシビリティツリー（`NN.aria.yml`）の該当箇所を本文に貼り、画像は同じ Linear イシューへ添付してリンクする。添付していない画像を「添付済み」と書かない。
- 外部の保存先（S3/R2 等の証跡用バケット、有料の録画サービス）は使わない。導入は追加予算と公開範囲の判断が要るため、人間が決める。

## 積み重ねた PR の追従

積み重ねた PR（base が前の PR のブランチ）を下からマージしたら、次の PR のブランチを `scripts/stack-sync.mjs` で main に追従させる。中身を変えずに、通常の merge と通常の push だけで済ませる。rebase、amend、force push はしない。

```bash
git fetch origin
node scripts/stack-sync.mjs --branch codex/issue-225-next --merged <前の PR の最終 head の SHA> --push
```

| 状況 | 動作 | 1行の結果 | 終了コード |
|---|---|---|---|
| ブランチがすでに main を含む | 何もしない | `変更なし` | 0 |
| main との試し merge（`git merge-tree`）が競合しない | 通常の `git merge origin/main` | `取り込んだ (通常の merge, …)` | 0 |
| 競合するが、前の PR が squash でマージされ、main の tree が前の PR の最終版の tree と同じで、その最終版をブランチが含む | `git merge -s ours origin/main`。前後で tree が同じことを検査し、違えば push せずに失敗する | `取り込んだ (squash 済みのため -s ours、tree 不変, …)` | 0 |
| それ以外の競合 | ブランチを動かさずに止まる | `競合あり … : <競合したファイル>` | 1 |
| 未コミットの変更がある、ref が見つからない等 | 何もせずに止まる | `失敗 …` | 2 |

- `--merged` には、前の PR がマージされた時点の head の SHA を渡す。GitHub の PR 画面の最後のコミットか、`gh pr view <番号> --repo dooochi8/minori_v2 --json headRefOid` で分かる。省くと squash の判定をせず、競合はすべて `競合あり` になる。
- `--push` を付けたときだけ、`git push origin HEAD:<ブランチ>` で通常の push をする。付けなければ、ローカルのブランチだけが進む。
- `--base`（既定 `origin/main`）、`--remote`（既定 `origin`）、`--no-fetch` も使える。
- `競合あり` なら、内容を見て手で解消する。手順は [fix-merge-conflicts](../.agents/skills/fix-merge-conflicts/SKILL.md)。解消も merge で行う。
- 2026-11-15 に #223 を squash でマージしたあと、#225 のブランチへ手で `git merge -s ours origin/main` を入れた（c7748f7）。このスクリプトはその手順を自動にしたもの（HIRANO-512）。

## 履歴と安全境界

- 2026-10-28 JST に、実装イシューの追跡を GitHub Issues と共有 GitHub Project #3 に移した。移行管理は [#207](https://github.com/dooochi8/minori_v2/issues/207)。2026-11-10 の決定で、実装イシューの正本は Linear に戻した。#207 の記録は履歴として残す。
- 旧HIRANO番号の当時の GitHub 移行先は [移行対応表](github-issue-map.json)。対応表は移行先の識別子であり、現時点の状態を保証しない。
- 2026-10-28 に v0.7 総覧の追跡文を GitHub 運用へ更新し、同版の SHA256SUMS を更新した。2026-11-10 にその文を Linear へ戻し、SHA256SUMS を再計算した。要件そのものと過去の検証結果は変更していない。
- `docs/requirements/v0.6/`、過去のHIRANO検証証跡、vendor原文・manifest・hash・licenseは履歴として維持する。
- `scripts/linear` は認証・通信前に終了64で拒否する。実装イシューの読み書きは [Linear手順](linear.md) の Linear MCP または Linear 公式の手順を使う。ラッパは復活させない。
- 既存の GitHub Issue を API・CLI・スクリプト・MCP等の自動化経由で削除しない。追跡先の変更を理由に close しない。本人が既存 Issue の取りやめを明示したときだけ、理由をコメントして読み戻し、`gh issue close N --repo dooochi8/minori_v2 --reason "not planned"` のあと読み戻す。完全削除はユーザー本人が GitHub UI で行う。
- GitHub Pro（2026-11-23から）、PR経由、main直接push禁止を維持する。Actions の spending limit は $5、それ以外の追加予算は0とする。既存のmerge・deploy・実費利用の承認条件は変更しない。秘密情報はコミットしない。tokenのscope追加、ActionsによるProject同期、有料アプリは要求・導入しない。

## ローカル検査

```bash
bash scripts/test-linear-cli.sh
bash scripts/test-linear-api.sh
bash scripts/sync-skills.sh --check
python3 -B scripts/check_pstack.py
node --test tests/skills.test.mjs tests/pstack.test.mjs tests/github-workflow.test.mjs
pnpm verify
```

`scripts/test-linear-*.sh` は、退役ラッパが通信前に拒否することを見る offline 検査です。実 Linear のイシュー作成や、実 GitHub の PR 作成の確認にはなりません。
