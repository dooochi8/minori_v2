# HIRANO-668 Gemini テキスト Adapter の契約

2026-12-13 JST。テキスト生成（mail・seisaku・youroku・geki）の Provider は Gemini（本人決定 2026-12-12）。この PR は Adapter だけを足す。Worker の受付・dispatch への接続は HIRANO-667、実 API での品質・速さ・原価の評価は HIRANO-610 で扱う。実 Provider の呼出、Secret 登録、deploy はしていない。

## 使い方

```ts
const provider = createGeminiTextAdapter({
  apiKey: bindings.GEMINI_API_KEY,
  modelId: approvedTextModel,
  fetch: approvedTransport,
  timeoutMs: approvedDeadlineMs,
});
```

- キーは Worker Secret `GEMINI_API_KEY`（`apps/api/src/ai-provider-env.d.ts`）から呼出元が渡す。未設定・空文字なら能力なしの閉じた Adapter を返し、通信しない。既存の実行関数は能力不足で `unsupported_model` にする。
- キーの形・modelId（`gemini-` で始まる小文字英数・`.`・`-`）・通信・期限（1〜300000ms）が不正なら、値を含まない固定エラー `invalid_gemini_text_configuration` で拒否する。model の許可リストは持たない。どの model を使うかは HIRANO-610 の評価で決める。
- キーは `x-goog-api-key` ヘッダーだけに載せ、URL・本文・結果・エラー・ログに出さない。Adapter はログを出さない。
- 送信は `contents` の単一 text part と `generationConfig`（`candidateCount: 1`、呼出元の `maxOutputTokens`、`responseMimeType: "application/json"`）。runId・試行回数は送らない。思考の設定は送らない（model ごとの既定のまま。上限と費用は HIRANO-610 で確認する）。

## 結果の正規化

| 観察結果 | ProviderResult |
| --- | --- |
| STOP、思考以外の text を結合して空でない | `succeeded`、`delivery: complete` |
| STOP で本文なし・空白だけ・思考だけ | `repairable_failure / empty_output` |
| MAX_TOKENS（出力上限での打ち切り） | `repairable_failure / constraint_violation` |
| prompt block、SAFETY・RECITATION・LANGUAGE・BLOCKLIST・PROHIBITED_CONTENT・SPII | `refused / provider_refusal` |
| HTTP 400 / 401・403 / 404 | `permanent_failure / invalid_request・forbidden・unsupported_model` |
| HTTP 429 | `repairable_failure / temporary_failure` |
| HTTP 408・504、自前の期限切れ | `acceptance_unknown / provider_timeout` |
| 通信例外、外部中断、5xx などその他の HTTP 状態 | `acceptance_unknown / provider_execution_state_unknown` |
| 壊れた JSON・UTF-8・MIME、1MiB 超の応答、未知の finish reason、text 以外の部品 | `acceptance_unknown / provider_result_invalid` |

入力は UTF-8 で 1MiB まで。応答の `responseId` は形式を検査したものだけを `providerRequestId` に残す。

## 画像 Adapter との共通部分

通信・期限・中断・本文の上限つき読取・HTTP 分類・prompt block の判定は `gemini-transport.ts` に置き、画像 Adapter（HIRANO-475）とテキスト Adapter が共有する。各 Adapter は送信本文と応答の decode だけを持つ。画像 Adapter の既存試験（`tests/gemini-image-adapter.test.mjs`）は変更なしで通る。

## 試験

`tests/gemini-text-adapter.test.mjs`。fetch を差し替え、`globalThis.fetch` を呼んだら失敗する。console 出力にキーが出ないことも確かめる。
