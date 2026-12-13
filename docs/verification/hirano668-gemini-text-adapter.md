# HIRANO-668 Gemini テキスト Adapter の契約

2026-12-13 JST。テキスト生成（mail・seisaku・youroku・geki）の Provider は Gemini（本人決定 2026-12-12）。この PR は Adapter だけを足す。Worker の受付・dispatch（HIRANO-667）は画像の Gemini だけを配線しており、テキスト機能を `providerId: gemini` で受け付ける配線と原価見積もりは後続で行う。実 API での品質・速さ・原価の評価は HIRANO-610 で扱う。実 Provider の呼出、Secret 登録、deploy はしていない。

## 使い方

```ts
const provider = createGeminiTextAdapter({
  apiKey: bindings.GEMINI_API_KEY,
  modelId: approvedTextModel,
  fetch: approvedTransport,
  timeoutMs: approvedDeadlineMs,
});
```

- キーは Worker Secret `GEMINI_API_KEY`（`apps/api/src/ai-worker-env.d.ts`）から呼出元が渡す。未設定・空文字なら能力なしの閉じた Adapter（`createProviderAdapter` の未設定時と同じ `unconfiguredProviderAdapter`）を返し、通信しない。実行関数を直接呼ぶと能力不足で `unsupported_model`、dispatch-worker の経路では `provider_not_configured` で解放される。画像 Adapter はキー必須のまま（未設定なら例外）で、Worker の配線（`worker-providers.ts`）が `isUsableGeminiApiKey` で先に判定している。
- 能力は `text` だけ。`responseMimeType` で JSON を求めるが、スキーマは強制しないので `structured_output` は名乗らない。
- キーの形・modelId（`gemini-` で始まる小文字英数・`.`・`-`）・通信・期限（1〜300000ms）が不正なら、値を含まない固定エラー `invalid_gemini_text_configuration` で拒否する。model の許可リストは持たない。どの model を使うかは HIRANO-610 の評価で決める。
- キーは `x-goog-api-key` ヘッダーだけに載せ、URL・本文・結果・エラー・ログに出さない。Adapter はログを出さない。
- 送信は `contents` の単一 text part と `generationConfig`（`candidateCount: 1`、呼出元の `maxOutputTokens`、`responseMimeType: "application/json"`）。runId・試行回数は送らない。思考の設定は送らない（model ごとの既定のまま。上限と費用は HIRANO-610 で確認する）。

## 結果の正規化

| 観察結果 | ProviderResult |
| --- | --- |
| STOP、思考以外の text を結合して空でない | `succeeded`、`delivery: complete` |
| STOP で content・parts なし、空白だけ、思考だけ | `repairable_failure / empty_output` |
| MAX_TOKENS（出力上限での打ち切り） | `repairable_failure / constraint_violation` |
| prompt block、SAFETY・RECITATION・LANGUAGE・BLOCKLIST・PROHIBITED_CONTENT・SPII | `refused / provider_refusal` |
| HTTP 400 / 401・403 / 404 | `permanent_failure / invalid_request・forbidden・unsupported_model` |
| HTTP 429 | `repairable_failure / temporary_failure` |
| HTTP 408・504、自前の期限切れ | `acceptance_unknown / provider_timeout` |
| 通信例外、外部中断、5xx などその他の HTTP 状態 | `acceptance_unknown / provider_execution_state_unknown` |
| 壊れた JSON・UTF-8・MIME、1MiB 超の応答、未知の finish reason、text 以外の部品（inlineData・fileData・functionCall など） | `acceptance_unknown / provider_result_invalid` |

入力は UTF-8 で 1MiB まで。応答の `responseId` は形式を検査したものだけを `providerRequestId` に残す。

## 画像 Adapter との共通部分

`gemini-generate-content.ts` が、設定の検査、入力の検査、送信本文の共通部分（単一 text part・候補1件・出力上限）、通信・期限・中断・本文の上限つき読取・HTTP 分類、応答の外枠（prompt block、候補1件、共通の拒否理由、思考 part の除外）を持つ。画像 Adapter（HIRANO-475）とテキスト Adapter は、出力設定と候補の decode だけを持つ。注入された fetch は関数として呼び、`this` を変えない（Workers の組み込み fetch は不正な `this` で例外になる）。通信層の詳しい試験は `tests/gemini-image-adapter.test.mjs`（変更なし）にあり、テキスト側は受け入れ条件の区分とテキスト固有の decode を試す。

## テキストの配線と HIRANO-610 で必ず確かめること

- 思考する model では思考トークンも `maxOutputTokens` に数えられる。mail・seisaku・youroku の上限は 1024 なので、思考の既定のままだと `MAX_TOKENS`（`constraint_violation`）で失敗し続けるおそれがある。接続前に、使う model の思考設定と上限を決める。
- 429 は分単位の制限も日次の割当切れも同じ状態で返る。今はすべて一時失敗（`temporary_failure`）にしている。割当切れを `quota_exhausted` に分けるかは、実応答の本文を確かめてから決める。

## 試験

`tests/gemini-text-adapter.test.mjs`。fetch を差し替え、`globalThis.fetch` を呼んだら失敗する。console 出力にキーが出ないことも確かめる。
