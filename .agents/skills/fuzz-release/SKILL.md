---
name: fuzz-release
description: ファジング（pnpm fuzz:api、FUZZ_RUNS の増量、UI ランダムウォーク）を回し、出た反例を重複確認・起票・再現テスト・修正の Draft PR まで進める。ファジングの実行を頼まれた時と、反例を扱う時に使う。
---

# 反例から修正 PR まで

コマンド・失敗の定義・fingerprint の規則・起票の判定・止める条件の正本は [fuzzing.md](../../../docs/harness/fuzzing.md)。このスキルは順番を決め、判定を `scripts/fuzz-release.mjs` に任せる。

## 1. 回す

[起点](../../../docs/release.md#ファジングの起点)のコミットで、次の3つを回す。デプロイ済みの環境と実 Provider には送らない。

- API: [fuzzing.md の「API のファザーの実行」](../../../docs/harness/fuzzing.md#api-のファザーの実行)
- プロパティテストの増量: [property-testing.md の「節目の増量実行」](../../../docs/harness/property-testing.md#節目の増量実行)。招待は時間がかかるので background で長い timeout を付ける。
- UI: [fuzzing.md の「UI ランダムウォークの実行」](../../../docs/harness/fuzzing.md#ui-ランダムウォークの実行)。`--role` は owner・admin・member の3つを回す。

## 2. 反例を記録する

- fingerprint は出力をそのまま写す（`pnpm fuzz:api` の JSON、UI は `summary.md` の表）。プロパティテストは `prop <テストファイル>;invariant;-`。
- 出力の再生コマンドで同じ反例がもう一度出ることを確かめる。出なければ記録しない。
- 1回の実行で出た反例は、3つの対象をまとめて1つの JSON に、実行した順で書く（形は [run.example.json](run.example.json)）。止める条件の数え方はこの JSON の中で決まる。

## 3. 重複を探して扱いを決める

1. 反例ごとに、Linear MCP の `list_issues`（team `hirano`、project `minori_v2`、`query` に fingerprint、`includeArchived: true`、状態の指定なし、`fields` に `description` と `status`）を `hasNextPage` が false になるまで取得する。取得に失敗したら起票せずに止める。
2. 本文の fingerprint が完全一致するものだけを `matches` に書く。`state` は `open`（未完了）・`done`・`canceled`。状態名が Duplicate のもの（種類は canceled）は重複先を読み、その ID と状態を書く。
3. `node scripts/fuzz-release.mjs triage <JSON>` を回す。

| 終了コード | 意味 | 次にすること |
|---|---|---|
| 0 | 止める条件に当たらない | 表のとおりにコメント・起票する |
| 1 | 止める条件に当たった | 表で「起票もコメントもしない」以外を行い、`✖` の理由と起点・fingerprint を出力の親イシューにコメントして止まる |
| 2 | 入力の誤り | `✖` の項目を直して回し直す |

## 4. 起票する

- 出力の「起票の文案」のタイトル・本文・親・関連を書き換えずに使う。
- 起票は [linear.md](../../../docs/linear.md) に従い、作成後に ID と本文を読み戻す。

## 5. 直す

起票したイシューごとに1イシュー1PR。別のセッションへ渡すときは [handoff-fix.json](handoff-fix.json)（実行そのものを渡すときは [handoff-run.json](handoff-run.json)）を写し、`issue`・`title`・`paths` を足して `node scripts/handoff-brief.mjs` で依頼文を作る。足りなければ `✖` で止まる。

1. 最小化した入力から再現テストを書き、修正前に失敗する出力を残す（[tdd](../tdd/SKILL.md)）。
2. 直す。`apps/api/tests/api-fuzz-known.json` に行があれば消す。再現テストを足すと `pnpm test:<suite>` が下限の上回りで落ちるので、示された `node scripts/test-floor.mjs --raise <suite> <件数>` を流し、`test-floor.json` を同じコミットに含める。
3. コミットし、`git fetch origin main` のあと `node scripts/fuzz-release.mjs weaken` を回す。終了コード 1 は、既存のテストを弱めている候補がある（テストの行の削除・変更。ファイルをまたいだ移動も含む。`numRuns` の削減、既知の失敗の追加、`test-floor.json` の引き下げ・削除、テストのファイルの削除・テストの外への移動、機能マップ・ハーネス・`package.json` の変更）。skip・only・todo は `pnpm verify` のハーネスが止める。候補ごとに弱めていない理由を PR に書き、マージせずに人の判断を待つ。
4. 再生コマンドが失敗しなくなったことと `pnpm verify` を確かめ、Draft の PR にする。本文は [検証成果物](../../../docs/github.md#検証成果物) の形。Draft を外すこととマージは人が決める。
