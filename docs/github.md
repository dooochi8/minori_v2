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

`.github/workflows/ci.yml` は、PR の毎回の push（Draft 中を含む）で、全部のジョブを動かす。Draft やラベルでジョブを省く仕組みは持たない（HIRANO-676）。main への push でも全部のジョブを動かすが、同じ内容を PR の CI で試し終えているときだけ、その結果を使い回す（下の「main での使い回し」、HIRANO-920）。ランナーは `ubuntu-latest` だけを使う。2026-12-13 にリポジトリを公開にした。公開リポジトリで標準ランナーだけを使うので、Actions の分数は無料。大きいランナー（larger runners）は有料なので使わない。

| ジョブ | 内容 |
|---|---|
| Reuse the pull request result | main への push でだけ動き、PR の CI の結果を使い回せるかを決める（`scripts/ci-reuse.mjs`） |
| Lint, typecheck, root tests, and build | lint・境界・ハーネス・型・Root tests・build。途中の検査が落ちても残りの検査の結果を出す |
| API tests (N/M) | API の試験をファイル単位で M 組に分けて回す |
| DB tests | DB の試験 |
| Drive scenarios (N/M) | 合成モードの全シナリオを、所要時間が均等になる M 組に分けて Chromium で回す |
| Browser matrix (WebKit and Android Chrome) | リリースマトリクスの3行（iPhone・iPad の WebKit、Pixel の Chromium）で `platform-main-flow` を回し、証跡を artifact `browser-matrix-evidence`（14日）に残す（[release-matrix.md](release-matrix.md)） |
| Changed branches are tested | 上の root・API・drive の記録を合わせ、変更した分岐の 90% 以上に試験が届いているかを見る（[verification.md](verification.md#変更した分岐の試験)）。3つのジョブが終わってから始まる。判定が働くのは PR だけで、main への push では比べる差分がないので、記録がそろっていれば通る |
| CI result | ほかの全ジョブの成功（main で使い回したときは、全部が skip であること）を求める。マージの判定に使う唯一のチェック（`scripts/ci-result.mjs`） |

- 「CI 緑」は、最新のコミットで `CI result` が成功していることを指す。PR では、main 専用の Reuse the pull request result のほかに、1つでも成功以外（失敗・取り消し・skip など）のジョブがあれば `CI result` は失敗する。main で使い回したときは、試験のジョブが全部 skip になっていることと、使い回す件数が下限を下回らないことを求める。
- 同じ PR に新しい push があると、進行中の古い実行は取り消される。main でも同じで、続けてマージすると先のコミットの実行は取り消される。取り消された実行の `CI result` は失敗（または取り消し）として古いコミットに残るが、判定に使うのは最新のコミットの結果だけ。
- `CI result` は `if: always()` で必ず動かす。skip した `CI result` は必須チェックで合格として扱われるため、取り消しのときに skip になる条件（`!cancelled()` など）を付けない。
- Drive scenarios が Chromium のために入れる OS のパッケージ（主にフォント、約 22 MB）は、Playwright の版とランナーのイメージの版ごとに `actions/cache` へ残す。apt のミラーが 100 kB/s 前後まで遅くなる回があり、導入だけで最大 284 秒かかったため（HIRANO-833）。apt を通すのは、同じ版の cache が main にも自分の PR にもない実行と、cache からの導入に失敗した実行。取った直後に残すので、後のシナリオが落ちても次の実行は cache を使える。
- DB tests は、何本目まで migration を当てたかごとに D1 の状態を1回だけ作り、各試験に写して使う。当てるのは本物の `wrangler d1 migrations apply`。migration を試験ごとに先頭から当てる書き方に戻すと、所要が「試験の数 × migration の数」で伸びる（HIRANO-833）。
- `paths-ignore` と文書だけの変更の判定は使わない。`CI result` そのものが作られないと必須チェックが Pending のまま残るうえ、`.md` を読む検査も外れるため。
- 競合のある PR では workflow が始まらず、`CI result` は Pending のまま残る。競合を解消して push すると動く。
- 判定は PR 側の `scripts/ci-result.mjs` と `.github/workflows/ci.yml` で、main で使い回すかは `scripts/ci-reuse.mjs` で決まる。この3つを変える PR は、レビューで判定の条件が弱まっていないかを確かめる。`CI result` の `needs` が全ジョブを含むことと、ジョブやステップを省く条件が増えていないことは `tests/ci-workflow.test.mjs` が、ジョブの結果のどの組み合わせで通るかは `tests/ci-result.test.mjs` の総当たりが確かめる。
- main には ruleset「main protection」がある（2026-12-31 JST に `GET rulesets/29399906` で確認。例外の担当はいない）。PR が必須で、必須チェックは `CI result`、force push と削除は禁止。最新の main への追従は必須にしていない（strict でない）ので、マージ後の組み合わせは main への push の実行で確かめる。自動マージは有効（2026-12-31 JST に `GET repos/dooochi8/minori_v2` の `allow_auto_merge`）。設定の変更は人間が決める。

### main での使い回し

squash マージのコミットは、PR の CI が試したマージコミットと、親（マージ前の main）も中身（Git の tree）も同じになることが多い。直近70件のマージで確かめると62件が同じで、main の CI は中央値13.3分をかけて同じ検査をくり返していた（2026-12-30、HIRANO-920）。

- 使い回す条件：次の全部がそろったとき。1つでも欠けるか、GitHub の情報を読めないときは、これまでどおり全部のジョブを動かす。理由は Reuse the pull request result のログに出る。
  - そのコミットが、題名の末尾の番号の PR をマージしたコミットである。
  - その PR の最後のコミットに、24時間以内に始まった成功の CI があり、artifact `test-counts` の親と tree が、main のコミットと一致する。
  - `pnpm-lock.yaml` が変わっていない（変わったときは、依存の cache を main に残すために動かす）。
  - CI の判定を決める3つのファイル（`ci.yml`・`ci-result.mjs`・`ci-reuse.mjs`）が変わっていない（変わったときは、main でだけ通る経路を試すために動かす）。
  - 変わったファイルが300件未満である（それ以上は、GitHub が一覧を全部は返さない）。
  - ブラウザ用の OS パッケージの cache が main に2つともある（ないときは、残すために動かす）。
  - その実行が1回目である。
- 24時間で切る理由：内容が同じでも、ランナーのイメージや日付で結果が変わりうるため。古い結果に頼る長さを1日に抑える。
- PR の番号を題名から読む理由：コミットから PR を引く API が、マージの直後に PR を返すかを確かめていないため。
- main の履歴でだけ結果が変わる検査は、PR の時点で落ちる形にする（例：phase0 の基点のコミットは `origin/main` の履歴にあることを求める）。
- 使い回したときも、件数を下限と比べ、main の `test-counts` を残す。
- 引き換え：同じ内容をもう一度試さなくなるので、たまに落ちる試験を main で見つける機会は減る。
- 全部を試し直したいとき：main の CI の実行を開き、Re-run all jobs を押す。2回目からは使い回さない（CI result だけが落ちたときの Re-run failed jobs は、1回目の判定のまま CI result をやり直す）。
- Reuse the pull request result のステップが落ちたときは、使い回さずに全部のジョブを動かす。ジョブごと時間切れになったときは、`CI result` が通っても実行全体は失敗と表示され、件数の下限にも使われないので、Re-run all jobs でやり直す。

## レビュー

PR は Draft で出し、Draft のまま次の2つのレビューを行う。指摘は Low・Nit も含めてすべて根拠と照合する。採用したものは同じブランチの追加コミットで直し、採らないものは理由を残す。指摘と対応は PR 本文かコメントに書く。PR に付いた Thermos 等のレビュー指摘も同じ扱いで確認する。

1. [thermos](../.agents/skills/thermos/SKILL.md) の自己レビュー（thermo-nuclear-review と code-quality の2観点）。
2. Agent ツールで `model` に `opus` を指定したサブエージェント（Opus 5.5）のレビュー。差分、対応する Linear イシューの受け入れ条件と「対象外」、関係する規約を渡し、読み取りだけで指摘を返させる。`opus` の指定は所有者の指定（2026-12-03、HIRANO-568）で、[実行対応](../.agents/skills/poteto-mode/references/runtime.md) の「モデルを固定しない」の例外にあたる。Agent ツールで `opus` を指定できない環境では、別のモデルで代わりにせず、未実施として PR と Linear イシューに書く。

認証・認可・外部入力・秘密情報・決済を変える PR は、[security-review](../.agents/skills/security-review/SKILL.md) も行い、指摘を同じ扱いで確認する。

指摘を直したら `pnpm verify` をやり直す。

上の2つのレビューはエージェントの実行であり、人間のレビューの代わりには数えない。セッションと同じモデルなら同一モデルの独立レビューとして報告し、別モデルのレビューとは呼ばない。マージの条件は次の「マージ」の節で決める。Codex（chatgpt-codex-connector）のレビューは 2026-12-02 の解約で終わったので待たない。PR に Codex の失敗や上限の自動コメントが付いても、レビューの結果として扱わない。

## マージ

PR は次の順で進める。順番を入れ替えない。

1. Draft で PR を作る。
2. Draft のまま、上の「レビュー」を行う（thermos、Opus のレビュー役、該当する PR は security-review）。
3. 指摘を Low・Nit まで、同じブランチの追加コミットで直す。採らない指摘は理由を PR に残す。
4. 直したあと `pnpm verify` をやり直し、終了コードとテスト件数を PR 本文に書く。
5. Draft を外す。
6. 最新コミットの `CI result` が緑になったら、squash でマージする。

所有者の決定（2026-12-12）で、Claude は自分の PR を、次の条件で Draft から外し、squash でマージする。

- Draft を外す条件：レビューの指摘がすべて解消していて（直したか、採らない理由を PR に残した）、直したあとの `pnpm verify` が通っている。レビューは、thermos の自己レビューと Opus のレビュー役。認証・認可・外部入力・秘密情報・決済を変える PR は security-review も含む。
- マージの条件：Draft を外す条件を満たしたうえで、最新コミットの `CI result` が緑である。

そのほかの決まり：

- base が main の PR は、Draft を外したあと、CI を待たずに squash の自動マージを予約してよい（所有者の指示、2026-12-13）。`CI result` は main の必須チェックなので、緑になるまでマージされない。base が main でない PR（積み重ねた PR）には必須チェックがないので、予約しない。下の PR がマージされ、base が main になってから進める。
- Draft を外したあとに直す必要が出たら、自動マージの予約を取り消してから push し、verify のやり直しから進め直す。判定に使うのは、その push のあとの最新コミットの `CI result`。
- Draft を外す条件が欠けたら、Draft のまま残し、欠けた条件を PR に書く。Opus のレビュー役を起動できない環境は、レビューが未実施なので条件を満たさない。
- CI が落ちたら原因を読んで直す。コードと関係のない失敗（runner が起動しないなど）は直そうとせず、PR に書いて所有者に知らせる。
- 仕様・範囲・優先度の判断や所有者の確認が要る PR は、論点と選択肢を書いて止まり、答えを待つ。
- main への直接 push と force push はしない。リポジトリの設定（ruleset、`allow_auto_merge` など）は変えない。deploy と実費利用の承認条件は、この節では変えない。
- クラウドセッションでは `gh pr` が使えない。Draft の PR は `gh api repos/dooochi8/minori_v2/pulls` に `-F draft=true` を付けて作る。Draft は `gh api -X POST repos/dooochi8/minori_v2/pulls/N/ccr/ready_for_review` で外し、自動マージは `gh api -X PUT repos/dooochi8/minori_v2/pulls/N/ccr/auto_merge -f merge_method=squash` で予約する。
- Claude がマージした変更を戻すときは、[リリースの「Claude がマージした変更を revert したとき」](release.md#claude-がマージした変更を-revert-したとき) に従う。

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
- ランタイム検証の証跡は `.artifacts/verify-app/<run>/evidence/` に出る。CI の証跡は、PR の Checks から CI の実行を開き、Summary の Artifacts の `drive-evidence-N`（shard ごと）から落とす（14日保存）。手順は [ランタイム検証](../.agents/skills/verify/references/runtime.md)。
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
- GitHub Pro（2026-11-23から）、PR経由、main直接push禁止を維持する。Actions は larger runners を使わない（理由は「[CI](#ci)」の節）。アカウントの支出上限は、private リポジトリや larger runners を使うときだけ効く。追加予算は0とする。マージの条件は「[マージ](#マージ)」の節のとおりで、deploy・実費利用の既存の承認条件は変更しない。秘密情報はコミットしない。tokenのscope追加、ActionsによるProject同期、有料アプリは要求・導入しない。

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
