---
name: fuzz-release
description: ファジング（pnpm fuzz:api、FUZZ_RUNS の増量、UI ランダムウォーク）を回し、出た反例を重複確認・起票・再現テスト・修正の Draft PR まで進める。ファジングの実行を頼まれた時と、反例を扱う時に使う。
---

# 反例から修正 PR まで

失敗の定義・fingerprint の規則・起票の判定・止める条件の正本は [fuzzing.md](../../../docs/harness/fuzzing.md)。このスキルは、その順番と、判定を手で行わないためのコマンドを決める。判定は `scripts/fuzz-release.mjs` が行い、`tests/fuzz-release.test.mjs` が固定する。

## 1. 回す

起点は [release.md の「ファジングの起点」](../../../docs/release.md#ファジングの起点)（最新の `gate-*`、なければ「起点なし main <コミット>」）。ローカルだけで回し、デプロイ済みの環境と実 Provider には送らない。

```bash
pnpm fuzz:api --runs 1000 --seed <seed>
pnpm typegen && pnpm exec tsc -b
FUZZ_RUNS=10 node --test tests/ai-run-property.test.mjs tests/offline-draft-property.test.mjs apps/api/tests/invitation-property.test.mjs
node scripts/verify-app.mjs launch --synthetic
node scripts/verify-app.mjs run explore/ui-random-walk --seed <seed> --steps 30 --role owner
node scripts/verify-app.mjs cleanup
```

増量の倍率と所要時間は [property-testing.md](../../../docs/harness/property-testing.md#節目の増量実行)。招待は `FUZZ_RUNS=100` で約1時間かかるので、background で長い timeout を付ける。

## 2. 反例を記録する

- fingerprint は出力をそのまま写す。`pnpm fuzz:api` は JSON の `fingerprint`、UI ランダムウォークは `summary.md` の表。プロパティテストは `prop <テストファイル>;invariant;-`。
- 出力の再生コマンド（`replay`、`FUZZ_SEED` と `--test-name-pattern`、`--seed`）で同じ反例がもう一度出ることを確かめる。出なければ記録しない。
- 反例ごとに [run.example.json](run.example.json) の形で書く。証跡は `.artifacts/` に置き、Git に入れない。

## 3. 重複を探して扱いを決める

1. 反例ごとに、Linear MCP の `list_issues`（team `hirano`、`query` に fingerprint、`includeArchived: true`、状態の指定なし）を `hasNextPage` が false になるまで取得する。取得に失敗したら起票せずに止める。
2. 候補の本文の fingerprint が完全一致するものだけを `matches` に書く。`state` は `open`（未完了）・`done`・`canceled`。Duplicate は重複先を読み、その ID と状態を書く。
3. `node scripts/fuzz-release.mjs triage <JSON>` を回す。

| 終了コード | 意味 | 次にすること |
|---|---|---|
| 0 | 止める条件に当たらない | 出力の表のとおりにコメント・起票する |
| 1 | 止める条件に当たった（11件目の起票、2回目以上の再発） | 表の「起票しない」以外を起票し、`✖` の理由と起点・fingerprint を HIRANO-542 にコメントして止まる |
| 2 | 入力の誤り | `✖` の項目を直して回し直す |

## 4. 起票する

- 起票の文案は出力の「起票の文案」を書き換えずに使う。タイトル・親・関連付けも出力のとおり。
- 起票は [linear.md](../../../docs/linear.md) に従い、作成後に ID と本文を読み戻す。
- 「コメントする」の行は、そのイシューに起点・seed・日時をコメントする。

## 5. 直す

起票したイシューごとに1イシュー1PR。別のセッションへ渡すなら [handoff-fix.json](handoff-fix.json) を写して `node scripts/handoff-brief.mjs` で依頼文を作る。ファジングの実行そのものを渡すなら [handoff-run.json](handoff-run.json)。

1. 最小化した入力から再現テストを書き、修正前に失敗する出力を残す（[tdd](../tdd/SKILL.md)）。
2. 直す。`apps/api/tests/api-fuzz-known.json` に行があれば消す。
3. `node scripts/fuzz-release.mjs weaken` を回す。終了コード 1 は既存のテストを弱めている（検査の削除・変更、`numRuns` の削減、既知の失敗の追加、`test-floor.json` の引き下げ、テストのファイルの削除）。skip・only・todo は `pnpm verify` のハーネス（`test-weakening`）が止める。マージせず、出力を PR に貼って HIRANO-542 にコメントし、人の判断を待つ。
4. 再生コマンドが失敗しなくなったことと `pnpm verify` を確かめ、Draft の PR にする。本文は [検証成果物](../../../docs/github.md#検証成果物) の形。Draft を外すこととマージは人が決める。
