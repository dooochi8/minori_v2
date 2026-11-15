# AI実行の状態遷移

利用者から見たAI実行（Run）の状態。状態IDは `apps/api/src/domain/ai/run.ts` の `RUN_STATUSES` と同じ。`tests/ai-run-property.test.mjs` が `transitionRun` と `resolveRunReconciliation` を全組合せで試し、下の2つの図の辺と一致することを検査する。図を変えずにコードの遷移を変えると、またはその逆をすると、テストが落ちる。

関連: REQ-AI-04（T-RETRY-01）、REQ-COST-01（T-COST-01）。

## 実行の状態

同じ状態への遷移は何もしない（冪等）。完了・失敗・取消からはどこへも進まない。

```mermaid
stateDiagram-v2
  state "受付済み" as queued
  state "生成中" as running
  state "結果を受信中" as streaming
  state "完了" as succeeded
  state "失敗" as failed
  state "取消" as cancelled
  [*] --> queued : 入力を確認して送信
  queued --> running : 実行を開始
  queued --> failed : 開始前に失敗
  queued --> cancelled : 利用者が取消
  running --> streaming : 結果の受信を開始
  running --> succeeded : 結果を保存
  running --> failed : 生成に失敗
  running --> cancelled : 利用者が取消
  streaming --> succeeded : 結果を保存
  streaming --> failed : 受信に失敗
  streaming --> cancelled : 利用者が取消
  succeeded --> [*]
  failed --> [*]
  cancelled --> [*]
```

## 精算確認待ちの解決

結果の保存や課金の確定が分からなくなった実行は「精算確認待ち」（`settlementStatus = reconciliation_pending`）になり、利用者には完了として見せない。あとで確認できた結果に応じて、次の辺だけで確定する。辺の末尾の `[...]` は解決の種類。

受付済み（`queued`）の実行は精算確認待ちにならない。永続層（`apps/api/src/domain/ai/persistence-private.ts`）が確認待ちにする条件を `running`・`streaming`・`succeeded`・`failed`・`cancelled` に限るため。テストもこの5状態だけを照合する。

検出事項（2026-11-15）: ドメイン関数 `resolveRunReconciliation` 自体は、`queued` かつ確認待ちという永続層では作られない入力を `failed` で確定できる。到達しない入力のため不具合とはしないが、型で表せない前提が2か所に分かれている。直すならドメイン側で `queued` を拒否する。判断は HIRANO-506 に記録した。

```mermaid
stateDiagram-v2
  state "生成中（確認待ち）" as running
  state "結果を受信中（確認待ち）" as streaming
  state "完了（確認待ち）" as succeeded
  state "失敗（確認待ち）" as failed
  state "取消（確認待ち）" as cancelled
  running --> succeeded : 結果を確認できた [succeeded]
  running --> failed : 結果がなかった [failed]
  streaming --> succeeded : 結果を確認できた [succeeded]
  streaming --> failed : 結果がなかった [failed]
  succeeded --> succeeded : 保存済みの結果で確定 [succeeded]
  failed --> failed : 失敗で確定 [failed]
  cancelled --> cancelled : 取消で確定 [cancelled]
```

## 不変条件（プロパティテスト）

- どんな操作列でも、状態は上の図の辺に沿ってしか変わらない。
- 完了・失敗・取消になった実行は、以後どの操作でも状態が変わらない。
- 取消した実行の結果は必ず `cancelled` になる。
- 精算確認待ちの解決は、一度保存された結果参照を別の参照で上書きしない。完了・取消の実行を失敗として確定しない。
