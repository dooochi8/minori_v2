# プロパティベーステストと状態遷移図

重要フローを例示のテストだけでなく、ランダムな操作列で不変条件を検査する。失敗すると fast-check が最小の反例まで縮めて表示する。状態遷移図は利用者から見た地図で、図とコードのずれはテストで検出する。

追跡: HIRANO-506。関連要件: REQ-PLAT-02（T-OFF-01）、REQ-AI-04（T-RETRY-01）、REQ-ORG-04（T-INVITE-01）。

## 対象

| フロー | 状態遷移図 | プロパティテスト | 図とコードの照合 |
|---|---|---|---|
| AI実行 | [ai-run.md](state-charts/ai-run.md) | `tests/ai-run-property.test.mjs` | `transitionRun`・`resolveRunReconciliation` を全組合せで試し、図の辺と完全一致 |
| オフライン下書き | [offline-draft.md](state-charts/offline-draft.md) | `tests/offline-draft-property.test.mjs` | 再送しない理由の表と `OfflineDraftResendBlockedReason` が一致 |
| AI 結果の観測（SSE の再接続） | なし（画面に出る状態は詳細画面の試験で見る） | `tests/ai-results-observation-property.test.mjs` | 図はない。拒否・502〜504・途中の切断・途中終了・オフラインをランダムに並べ、通信が戻れば全イベントを1度ずつ順に受け取って終端で止まること、オンラインのまま終わらない実行は上限で止まること、401・403・404・500 はその1回で止まることを検査する |
| 下書きの未保存の判定 | なし（状態は `TextEditorState` の3つ） | `tests/text-editor-unsaved-property.test.mjs` | 図はない。編集・自動保存・保存の失敗・再読込をランダムに並べ、未保存の判定が「画面の本文とサーバーの本文が違う」と毎回一致することを検査する。権限を失う失敗（401・403・404）はエディタが下書きを破棄し、離脱の扱いを画面ごとに決めるので入れない |
| 手で書いた内容の次の生成への引き継ぎ | なし | `tests/text-draft-handoff-property.test.mjs` | 図はない。受付の確かめ直し、断られた理由、返事の途切れ、遅れて届いた古い依頼の結果をランダムに並べ、待っている間は書いた内容が残り、解除すれば送信前の引き継ぎへ戻ることを検査する |
| 端末の後片付けとログインの重なり | なし | `tests/offline-lifecycle-property.test.mjs` | 図はない。後片付けと復元を、利用者・札の古さ・始まる間隔を変えて重ね、後片付けした利用者が残らないこと、下書き・「ログイン済み」の印・園の選択が端末の利用者と一致することを検査する。別のタブの操作は入れず、`tests/offline-lifecycle.test.mjs` の順を固定した試験で見る |
| 招待 | [invitation.md](state-charts/invitation.md) | `apps/api/tests/invitation-property.test.mjs` | 状態と `InvitationStatus` が一致。ローカルD1上の招待APIで観測した遷移がすべて図の辺で、図の全辺を観測する。同時に届いた受け入れ・再送・取消を、D1 の呼び出しごとに fast-check の `scheduler` が選んだ順で1つずつ進め、二重参加・古いリンクの受け入れ・取消と参加の両立が起きないことも検査する |
| 期限切れの本文の削除 | なし | `apps/api/tests/expired-bodies-property.test.mjs` | 図はない。2つの園の保持期間の変更（短縮・延長・予約だけ・発効済み）と、本文の古さ（期限の1ミリ秒前後を含む）と Run の状態をランダムに重ね、定時処理のあとに残る本文が、期限の前の本文と処理中の入力だけになることを検査する。期限の書き換えが終わる前に消し始めた場合も同じ結果になることを見る |
| 検索の出典 | [hirano642-web-search.md](../verification/hirano642-web-search.md) | `tests/web-search.test.mjs` | 図とは照合しない。URL の組をランダムに作り、読めた下書きの出典が必ず保存した一覧にあることを確かめる |

いずれも `pnpm test`（つまり `pnpm verify`）に含まれる。招待は Miniflare のD1を使うため約40秒かかる（同時実行のプロパティを含む）。期限切れの本文の削除も同じ D1 で約15秒。ほかは1秒未満。

## 節目の増量実行

リリース前などの節目にだけ、試行回数を増やして回す（[fuzzing.md](fuzzing.md) の `prop`）。ふだんの `pnpm test` は回数を変えない。

```bash
FUZZ_RUNS=100 node --test tests/ai-run-property.test.mjs tests/ai-results-observation-property.test.mjs tests/offline-draft-property.test.mjs tests/text-editor-unsaved-property.test.mjs tests/text-draft-handoff-property.test.mjs tests/offline-lifecycle-property.test.mjs apps/api/tests/invitation-property.test.mjs apps/api/tests/expired-bodies-property.test.mjs
FUZZ_RUNS=100 FUZZ_SEED=-1234 node --test --test-name-pattern="再送が許可される" tests/offline-draft-property.test.mjs   # 失敗の表示の seed で1つのプロパティを再生する
```

- 先に `pnpm typegen && pnpm exec tsc -b` で `dist` を作る（`pnpm test` を一度通せば揃う）。
- `FUZZ_RUNS` は各プロパティの `numRuns` に掛ける倍率（1〜10,000 の整数）。`FUZZ_SEED` を渡すと、その `node --test` で回る全プロパティをその seed で回す。どちらも整数でなければ回す前に止まる。仕組みは `tests/helpers/fuzz-runs.mjs` の `fuzzOptions` で、新しいプロパティも `fc.assert(..., fuzzOptions({ numRuns }))` で書く（`numRuns` を省くと止まる）。
- 失敗すると fast-check が `{ seed: …, path: "…" }` と縮小後の反例を表示する。同じ `FUZZ_RUNS` と `FUZZ_SEED` で、`--test-name-pattern` でそのプロパティだけに絞って回すと同じ反例が出る。
- 招待の同時実行は `tests/helpers/serialized-interleaving.mjs` が、D1 の呼び出しごとに `scheduler` の待ちを置き、全リクエストが待ちに着いてから1つずつ進める。どの順に進めるかは seed で決まる。反例には D1 の呼び出しの順番（`schedulerFor()` の一覧）が出る。1つのリクエストが D1 を同時に2つ呼ぶと、この前提が崩れるので失敗する。
- `FUZZ_RUNS=100` の所要時間の目安（2026-12-15、クラウド環境）：AI実行 約1秒、AI 結果の観測 約6秒（2026-12-27）、オフライン下書き 約1秒、下書きの未保存の判定 約6秒（2026-12-28）、端末の後片付けとログインの重なり 約15秒（2026-12-30）、招待 約1時間（順次の操作列 4,000 回で約46分、同時実行 1,000 回で約12分）。招待だけ時間を抑えたいときは `FUZZ_RUNS=10` から始める。
- 反例が出たら [fuzzing.md](fuzzing.md) の「反例の記録」と「起票」に従い、テストを弱めない。

## 書き方

- 不変条件は利用者から見える約束で書く（「ログアウト後に本人の下書きが残らない」）。実装の内部状態の形は検査しない。
- 状態を持つものは、操作列を実装と単純なモデルの両方に与えて比べる（モデルベース）。オフライン下書きが例。
- 外部境界（D1、HTTP）を通すものは、本番と同じルーターとmigrationをローカルで使う。招待が例。
- 稀な経路は `fc.assert` の `examples` で毎回実行する。ランダム生成だけに頼ると、図の辺を観測できない回が出る。
- 反例が出たら、まず図とコードのどちらが正しいかを決める。プロダクトの不具合なら Linear に起票し、テストを弱めない。
- 状態遷移図は Mermaid の `stateDiagram-v2`。`state "表示名" as 状態ID` と `from --> to : 説明` の形にすると `tests/helpers/state-chart.mjs` が読める。辺の種類を区別するときは説明の末尾に `[種類]` を付ける。

## ライブラリの比較（search-first）

2026-11-15 に比較した。依存の追加は fast-check 1つだけ。

| 候補 | 状態 | 縮小（shrinking） | 非同期・モデルベース | 依存 | 判断 |
|---|---|---|---|---|---|
| fast-check 4.10.2 | 継続的にリリース（最終 2026-09-19） | あり | `asyncProperty`、`commands` | `pure-rand` のみ、MIT | 採用 |
| jsverify | 長期間更新なし | 限定的 | なし | — | 不採用 |
| testcheck-js | 長期間更新なし | あり | なし | — | 不採用 |
| 自前の乱数生成 | 依存なし | なし（自作が必要） | 自作 | なし | 縮小と再現の実装が重く不採用 |

`node:test` と組み合わせるだけで、テストランナーは変えない。root と `@minori/api` の devDependencies に固定版で入れた。

## 既知の検出事項

- `resolveRunReconciliation` は、永続層では作られない「受付済みかつ精算確認待ち」の入力を受け付ける。図は到達できる状態だけを描き、詳細は [ai-run.md](state-charts/ai-run.md) に書いた。

## 解消済みの検出事項

- 招待の順次の操作列は、`expire` が5回以上重なると owner の Session が絶対期限（30日）を超え、再送が 401 になって失敗していた（HIRANO-679。`FUZZ_RUNS=100` の 3,651 回目で seed `-1233237497`、path `3650:2:11`。CI では seed `728561092`）。試験の前提のずれで、製品の不具合ではなかった。HIRANO-679 で、各操作の直前に操作者がログインし直す（Session の作成・更新・期限を時計に合わせる）形にし、反例を `examples` に足した。

## モデル検査

TLA+ などのモデル検査は、費用対効果を評価した提案だけを [model-checking.md](model-checking.md) に置いた。導入は人間が判断する。
