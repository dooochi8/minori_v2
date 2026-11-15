# プロパティベーステストと状態遷移図

重要フローを例示のテストだけでなく、ランダムな操作列で不変条件を検査する。失敗すると fast-check が最小の反例まで縮めて表示する。状態遷移図は利用者から見た地図で、図とコードのずれはテストで検出する。

追跡: HIRANO-506。関連要件: REQ-PLAT-02（T-OFF-01）、REQ-AI-04（T-RETRY-01）、REQ-ORG-04（T-INVITE-01）。

## 対象

| フロー | 状態遷移図 | プロパティテスト | 図とコードの照合 |
|---|---|---|---|
| AI実行 | [ai-run.md](state-charts/ai-run.md) | `tests/ai-run-property.test.mjs` | `transitionRun`・`resolveRunReconciliation` を全組合せで試し、図の辺と完全一致 |
| オフライン下書き | [offline-draft.md](state-charts/offline-draft.md) | `tests/offline-draft-property.test.mjs` | 再送しない理由の表と `OfflineDraftResendBlockedReason` が一致 |
| 招待 | [invitation.md](state-charts/invitation.md) | `apps/api/tests/invitation-property.test.mjs` | 状態と `InvitationStatus` が一致。ローカルD1上の招待APIで観測した遷移がすべて図の辺で、図の全辺を観測する |

いずれも `pnpm test`（つまり `pnpm verify`）に含まれる。招待は Miniflare のD1を使うため約40秒かかる。ほかは1秒未満。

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

## モデル検査

TLA+ などのモデル検査は、費用対効果を評価した提案だけを [model-checking.md](model-checking.md) に置いた。導入は人間が判断する。
