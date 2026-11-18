# 2並列のクラウドセッション運用（段階3の B）

状態: 準備完了・試行前。追跡は Linear の HIRANO-515（親 HIRANO-511 [SPEED]）。設計の背景は [factory.md](factory.md) の「B. クラウドエージェントでの並列実行」。

独立した Linear イシューを2つのクラウドセッションへ同時に割り当て、待ち時間を減らす。承認条件は変えない。マージは人が行う。

## 始める前提

- CI の並列化（HIRANO-510）が main に入っている。CI 1回の待ち時間は約11〜14分。
- 依頼文は `handoff-brief` スキル（`node scripts/handoff-brief.mjs <JSON>`）で作る。下の「依頼に必ず書くこと」はスクリプトが必ず出力し、欠けた項目は `✖` で止まる。
- 各セッションは最初の `pnpm install` で push 前の検査（`.githooks/pre-push`）が有効になる。lint・境界・ハーネス・型の失敗は push の時点で止まる。
- 並列数は2から始める。増やすかどうかは、試行の記録を見て人が決める。

## イシューの選び方

1. 各イシューの本文に「変更予定パス」を書く。glob で書いてよい。

   ```markdown
   ## 変更予定パス
   - scripts/stack-sync.mjs
   - tests/stack-sync.test.mjs
   - docs/github.md
   ```

2. 割り当てる前に、2つの変更予定パスを照合する。

   ```bash
   node scripts/parallel-check.mjs --a "scripts/stack-sync.mjs,tests/stack-sync.test.mjs,docs/github.md" \
     --b "scripts/verify-app.mjs,tests/verify-app.test.mjs,.agents/skills/verify/**"
   ```

   - 終了コード 0 なら並列にしてよい。
   - 1 なら理由が表示されるので、そのイシューは直列にする。
   - 判定するのは、同じファイル、同じディレクトリの重なり、直列にするパス、空の宣言の4つ。

3. 作業の途中で予定外のパスを触る必要が出たら、作業を止めて変更予定パスを更新し、もう一度照合する。重なったら、後から始めた方が待つ。

## 直列にするパス

同時に1つのセッションだけが変更してよいパス。`scripts/parallel-check.mjs` の `SERIAL_PATHS` が正本で、この表は説明。

| パス | 理由 |
|---|---|
| `AGENTS.md` | 全セッションの規範。同時に変えると規範が食い違う |
| `package.json`、`pnpm-lock.yaml`、`pnpm-workspace.yaml` | 依存・スクリプトの競合が起きやすく、lockfile は手で解けない |
| `harness.config.json`、`harness-baseline.json`、`.oxlintrc.json` | ハーネスの上限とルール。並列で prune すると件数がずれる |
| `.github/**` | CI・テンプレート。全 PR の検査が変わる |
| `packages/db/drizzle/**` | migration は番号順で、並列に足すと衝突する |

直列のパスに触るイシューは、並列の枠を使わずに単独で進める。

## 依頼に必ず書くこと

最初の依頼に次をすべて書く。`scripts/handoff-brief.mjs` がこの一覧を出力し、`tests/handoff-brief.test.mjs` が固定する。後から指示を足すと、届くのが遅れて、食い違いや許可待ちが起きる（2026-11-15 の実例）。

- 対象のリポジトリ、Linear イシュー、ブランチ名（`codex/issue-<ID>-<slug>`）。base は main。
- 変更予定パスと、`parallel-check` の結果。予定外のパスに触る前に止まること。
- 1イシュー1PR とすること。main の変更は merge で取り込み、rebase と force push はしないこと。
- 完了条件：`pnpm verify` の成功、変更した機能のランタイム検証の証跡、Linear への記録と読み戻し。
- 許可の範囲：PR の作成と Draft の解除はしてよい。マージ、自動マージ、承認条件の変更、追加予算の発生はしない。
- 所有者の判断を転送するときは、「所有者本人の回答」と分かる形で書く。受け取ったセッションがそれを本人の了承として扱えるようにするため。

## 進め方

1. オーケストレーター（親セッション）は、候補のイシューから重ならない2つを選び、`parallel-check` の結果と依頼文を添えて2つのセッションを起動する。
2. 各セッションは、1イシュー1PR で進める。PR を作ったら Linear を In Review にする。
3. オーケストレーターは、2つの PR の CI とレビューを見張り、指摘を各セッションへ渡す。マージはしない。
4. 1つの PR がマージされたら、もう一方の PR が main と競合していないか確かめる。競合していたら、担当セッションが main を merge で取り込む。
5. 2つとも終わったら、試行の記録（下）を HIRANO-515 に残す。

## 試行の記録

1回の並列ごとに次を記録する。

| 項目 | 例 |
|---|---|
| 組み合わせたイシュー | HIRANO-512 と HIRANO-516 |
| 着手から2つの PR が CI 成功になるまでの時間 | |
| 並列の PR 間の競合の回数 | |
| CI の待ち時間（最長） | |
| レビュー待ちの PR の数（最大） | |
| 依頼の後出しや許可待ちが起きたか | |

## 止める条件

次のどれかが起きたら並列をやめ、単独に戻す。そのうえで原因を規範・スクリプト・雛形へ反映する。

- 並列の PR 間の競合が、週に2回以上起きる。
- CI の待ち時間が30分を超える。
- レビュー待ちの PR が5件を超える。人のレビューが律速なら、並列を増やしても速くならない。
- 直列のパスへの予定外の変更が起きる。

## 最初の試行の候補

HIRANO-511 の子から、照合して重ならない組み合わせを選ぶ。

| 組み合わせ | 変更予定パス（想定） | 照合結果 |
|---|---|---|
| HIRANO-512（積み重ねた PR の追従）と HIRANO-516（検証シナリオを増やす） | `scripts/stack-sync.mjs`、`tests/stack-sync.test.mjs`、`docs/github.md` ／ `scripts/verify-app.mjs`、`tests/verify-app.test.mjs`、`.agents/skills/verify/**` | 重なりなし |

- HIRANO-513（push 前の検査）は `package.json` を変える見込みなので直列。
- HIRANO-518（useEffect）は `harness-baseline.json` を変えるので直列。
- HIRANO-517（成果物の自動生成）は `docs/github.md` と `scripts/verify-app.mjs` で上の2つと重なる。
