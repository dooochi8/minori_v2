# 並列のクラウドセッション運用（段階3の B）

状態: 運用中。追跡は Linear の HIRANO-515（親 HIRANO-511 [SPEED]）。設計の背景は [factory.md](factory.md) の「B. クラウドエージェントでの並列実行」。

独立した Linear イシューを複数のクラウドセッションへ同時に割り当て、待ち時間を減らす。親セッション（開発リード。以下 Eng Lead）が、毎日9〜18時（JST）の毎時、Linear の Todo から1イシューを1セッションへ依頼する。

マージは、[GitHub手順の「マージ」](../github.md#マージ) の条件を満たした PR を、担当セッションの Claude が squash で行う（所有者の決定、2026-12-12）。deploy と実費利用の承認条件は変えない。

## 始める前提

- CI の並列化（HIRANO-510）が main に入っている。CI 1回の待ち時間は約11〜14分。
- 依頼の手順の正本は [依頼の共通手順](request-procedure.md)。依頼文はその数行の形で、`handoff-brief` スキル（`node scripts/handoff-brief.mjs <JSON>`）が検査して出力する。欠けた項目は `✖` で止まる。
- 各セッションは最初の `pnpm install` で push 前の検査（`.githooks/pre-push`）が有効になる。失敗は push の時点で止まる（[検査の一覧](../development.md#push-前の検査)）。
- 作業中のセッションは最大3本（所有者の決定、2026-12-12）。所有者の確認待ちで止まったイシューは、この数に入れない。上限を変えるかどうかは、試行の記録を見て所有者が決める。

## イシューの選び方

1. 各イシューの本文に「変更予定パス」を書く。glob で書いてよい。

   ```markdown
   ## 変更予定パス
   - scripts/stack-sync.mjs
   - tests/stack-sync.test.mjs
   - docs/github.md
   ```

2. 割り当てる前に、新しく割り当てるイシューと、作業中のイシューそれぞれの変更予定パスを照合する。`parallel-check` は2つずつ比べるので、相手の数だけ実行する。確認待ちで PR が開いたままのイシューも、照合の相手に含める。

   ```bash
   node scripts/parallel-check.mjs --a "scripts/stack-sync.mjs,tests/stack-sync.test.mjs,docs/github.md" \
     --b "scripts/verify-app.mjs,tests/verify-app.test.mjs,.agents/skills/verify/**"
   ```

   - すべての組が終了コード 0 なら並列にしてよい。
   - 1 なら理由が表示されるので、そのイシューは直列にする。
   - 判定するのは、同じファイル、同じディレクトリの重なり、直列にするパス、空の宣言の4つ。

3. 作業の途中で予定外のパスを触る必要が出たら、作業を止めて変更予定パスを更新し、もう一度照合する。重なったら、後から始めた方が待つ。

## 直列にするパス

同時に1つのセッションだけが変更してよいパス。`scripts/parallel-check.mjs` の `SERIAL_PATHS` が正本で、この表は説明。

| パス | 理由 |
|---|---|
| `AGENTS.md` | 全セッションの規範。同時に変えると規範が食い違う |
| `package.json`、`pnpm-lock.yaml`、`pnpm-workspace.yaml` | 依存・スクリプトの競合が起きやすく、lockfile は手で解けない |
| `harness.config.json`、`harness.banned-global.json`、`harness-baseline.json`、`.oxlintrc.json` | ハーネスの上限とルール。並列で prune すると件数がずれる |
| `.github/**` | CI・テンプレート。全 PR の検査が変わる |
| `packages/db/drizzle/**` | migration は番号順で、並列に足すと衝突する |

直列のパスに触るイシューは、並列の枠を使わずに単独で進める。

## 依頼に書くこと

最初の依頼は [依頼の共通手順](request-procedure.md) の数行（`/poteto-mode HIRANO-N タイトル`、`Linear:`、`予約番号:`、`この件だけの注意:`）だけにする。1イシュー1PR、変更予定パスの照合、レビュー、マージの条件、Linear への記録は、受け取ったセッションがその文書と [AGENTS.md](../../AGENTS.md) から読む。後から指示を足すと、届くのが遅れて、食い違いや許可待ちが起きる（2026-11-15 の実例）。

並列の運用で「この件だけの注意」に入れるもの。`scripts/handoff-brief.mjs` が項目から出力し、`tests/handoff-brief.test.mjs` が固定する。

- 同時に進めるイシューと、その変更予定パス。予定外のパスに触る前に止まり、変更予定パスを更新して照合し直すこと。
- 並列で進めるときは、親セッションへ PR の URL と、作業を始めた時刻・PR を作った時刻・CI が成功した時刻・マージした時刻（JST）を知らせること（下の「試行の記録」に使う）。
- 直列にするパスに触るので単独で進めること。
- 積み重ねる PR の base と、PR の外に残る完了条件（あれば）。
- Draft のまま所有者に残すイシューは、Draft を外さずマージしないこと（依頼の `undraft` を `false` にする）。
- 所有者の判断を転送するときは、「所有者本人の回答」と分かる形で書く。受け取ったセッションがそれを本人の了承として扱えるようにするため。

## 進め方

1. Eng Lead は、Linear の Todo から、作業中のイシューと重ならないものを選び、`handoff-brief` で作った依頼文でセッションを起動する。
2. 各セッションは、1イシュー1PR で進める。Draft で PR を作ったら Linear を In Review にする。
3. 各セッションは、自分の PR の CI とレビューを見張る。マージの条件を満たしたら、Draft を外して squash マージし、Eng Lead に知らせる。条件が欠けたら、マージせずに欠けた条件を PR に書き、Eng Lead に知らせる。
4. 仕様・範囲・優先度の判断が要るセッションは、論点と選択肢を Eng Lead に知らせて止まる。Eng Lead が所有者に聞き、答えを「所有者本人の回答」としてそのまま返す。
5. 所有者の確認待ちで止まったイシューは、確認待ちとして残す。Eng Lead は、次の Todo に進む。
6. 各セッションは、ほかの PR がマージされたら、自分の PR が main と競合していないか確かめる。競合していたら、main を merge で取り込む。
7. 並列で進めたイシューが終わったら、試行の記録（下）を HIRANO-515 に残す。

## 試行の記録

1回の並列ごとに次を記録する。

| 項目 | 例 |
|---|---|
| 組み合わせたイシュー | HIRANO-512 と HIRANO-516 |
| 着手からすべての PR が CI 成功になるまでの時間 | |
| 並列の PR 間の競合の回数 | |
| CI の待ち時間（最長） | |
| 所有者の確認待ちの PR の数（最大） | |
| 依頼の後出しや許可待ちが起きたか | |

## 止める条件

次のどれかが起きたら並列をやめ、単独に戻す。そのうえで原因を規範・スクリプト・雛形へ反映する。

- 並列の PR 間の競合が、週に2回以上起きる。
- CI の待ち時間が30分を超える。
- 所有者の確認待ちの PR が5件を超える。人の確認が律速なら、並列を増やしても速くならない。
- 直列のパスへの予定外の変更が起きる。

## 最初の試行の候補（2026-11 時点の記録）

HIRANO-511 の子から、照合して重ならない組み合わせを選んだ。

| 組み合わせ | 変更予定パス（想定） | 照合結果 |
|---|---|---|
| HIRANO-512（積み重ねた PR の追従）と HIRANO-516（検証シナリオを増やす） | `scripts/stack-sync.mjs`、`tests/stack-sync.test.mjs`、`docs/github.md` ／ `scripts/verify-app.mjs`、`tests/verify-app.test.mjs`、`.agents/skills/verify/**` | 重なりなし |

- HIRANO-513（push 前の検査）は `package.json` を変える見込みなので直列。
- HIRANO-518（useEffect）は `harness-baseline.json` を変えるので直列。
- HIRANO-517（成果物の自動生成）は `docs/github.md` と `scripts/verify-app.mjs` で上の2つと重なる。
