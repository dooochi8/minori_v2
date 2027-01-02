# HIRANO-813 Claude テキスト Adapter の契約

2026-12-28 JST。文章の4機能（mail・seisaku・youroku・geki）を、園が登録した Claude のキーで呼べるようにした。`providerId: claude` で選び、使えるのは `APP_ENV=development` だけ。本番で開けるのは、園ごとの月の線（HIRANO-814）と実 Provider の公開（HIRANO-610、費用の承認が要る）の後。実 API は一度も呼んでいない。要求と応答の形は、公式文書と公式 SDK の型定義に照らして確かめた（下の「公式の仕様との照合」）。

## 送るもの

`POST https://api.anthropic.com/v1/messages`。ヘッダーは `x-api-key` と `anthropic-version: 2026-10-21`。キーの確認（モデル一覧）も同じ版で呼ぶ（`apps/api/src/domain/ai-keys/anthropic-api.ts`）。

| 項目 | 値 | 理由 |
|---|---|---|
| `model` | 受付の設定の `modelId`。価格表にある `claude-opus-5-6`・`claude-sonnet-5-6`・`claude-haiku-5-5` だけ | 原価を見積もれないモデルを使わない |
| `max_tokens` | 機能の出力上限＋4,096 | 思考のトークンもこの上限に数えられる。機能の上限のままだと、思考だけで打ち切られる |
| `output_config.effort` | `low` | 短い定型の文章のため。品質との兼ね合いは HIRANO-610 で確かめる |
| `output_config.format` | 機能の出力スキーマ（`json_schema`） | 決まった形の JSON だけを受け取る |
| `service_tier` | `standard_only` | 園の契約に優先枠があっても、価格表と違う料金にしない |
| `tools` | 検索する機能だけ、検索の道具1つ（[HIRANO-642](hirano642-web-search.md)） | 検索しない機能には渡さない |
| `messages` | 利用者の依頼文1件 | runId・試行回数・園や職員の ID は送らない |

4,096 と `low` は提案値。

Claude が受け付けるスキーマの指定は限られる。`claude-output-schema.ts` が、文字数・件数・数値の範囲の指定を外し、`minItems` を0か1に丸める。外した制約は、受け取った後に各機能の `parse*Output` が調べる。知らない指定が増えたら、黙って落とさず、送らずに `invalid_request`（`provider_not_called`、原価0円）で終える。

自動で別のモデルへ切り替える `fallbacks` は使わない。Run に記録したモデルと料金が、実際に動いたものと違ってしまうため。

## 結果の正規化

| 観察結果 | ProviderResult |
|---|---|
| `end_turn`。思考を除いた最後の text | `succeeded` |
| `end_turn` で text が無い、空白だけ | `repairable_failure / empty_output` |
| `max_tokens`、`model_context_window_exceeded` | `repairable_failure / constraint_violation` |
| `schema_enforcement_failed` | `repairable_failure / schema_invalid` |
| `refusal` | `refused / provider_refusal`。理由の説明文は読まない |
| 400 `invalid_request_error` で、文の先頭が `You have reached your specified API usage limits` か `You have reached your specified workspace API usage limits` | `quota_exhausted`、`billing_blocked` |
| それ以外の 400、知らない指定のある出力の形、大きすぎる入力（この2つは送らない） | `invalid_request` |
| 401 `authentication_error` | `forbidden`、`key_rejected` |
| 402 | `quota_exhausted`、`billing_blocked` |
| 403 `permission_error` | `forbidden`、`permission_denied` |
| 404 `not_found_error` | `unsupported_model`、`model_unavailable` |
| 429 で `error_code` が `enforced_spend_limit_reached`（月の利用枠）か `contract_spend_limit_reached`（契約の上限） | `quota_exhausted`、`billing_blocked` |
| それ以外の 429、529 `overloaded_error` | `repairable_failure / temporary_failure` |
| 408・504、自前の期限切れ | `acceptance_unknown / provider_timeout` |
| ほかの 5xx（500 の `timeout_error` を含む）、形の違う 529、409・413、3xx、通信の例外、中断 | `acceptance_unknown / provider_execution_state_unknown` |
| 壊れた JSON、1MiB を超える応答、知らない終了理由、使っていない機能の部品 | `acceptance_unknown / provider_result_invalid` |

401・403・404 は、番号が同じでもエラーの種類が読めなければ、キーの状態を変えない。400〜404 と、混雑に分けた 429・529 は `uncharged` を付け、原価を0円で記録する。公式文書で「Claude が動く前に断る」と書かれているのは出力の形の準備の 429・529 だけで、残りが課金されないことは推測。HIRANO-610 で請求と照らす。応答の `request-id` は `providerRequestId` に残す。

## 原価

価格表は `claude-models.ts` の `CLAUDE_USD_PRICING`（`anthropic-standard-2026-12-30`）。2026-12-28 に [公式の料金](https://platform.claude.com/docs/en/about-claude/pricing) を写し、2026-12-30 に検索の料金と、Haiku の入力が10万トークンを超えたときの単価を足した。為替は画像と同じ仮の1ドル150円。

| モデル | 入力／出力（100万トークン） | 1回の例（入力1,200・出力700） | 上限の見積もり（mail／geki） |
|---|---|---|---|
| Claude Opus 5.6 | $4／$20 | 2.82円 | 62.9円／86.5円 |
| Claude Sonnet 5.6 | $2／$10 | 1.41円 | 31.4円／43.3円 |
| Claude Haiku 5.5 | $0.10／$0.50 | 0.07円 | 1.6円／2.2円 |

- 受付では上限の見積もり以上を予約する（足りない設定は不正として受付を閉じる）。精算では、応答の `usage` の実際のトークン数で計算し直す。失敗・打ち切り・拒否でも、使用量があれば同じように記録する。
- `usage` が無い、数えられない、キャッシュのトークンが混じる、のどれかなら、上限の見積もりを記録する（`pricing_version` に `-max-estimate`）。
- 拒否には課金されない場合もあるが、見分けずに使用量で計上する。実際の請求より多めになることがある。
- 推論の場所が `global` 以外、または分からないときは、公式の割増（1.1倍）で計算する。
- 上限の見積もりは、入力 69,632 トークン（依頼文の上限 65,536 バイト＋出力の形などの説明 4,096）と、`max_tokens` いっぱいの出力で計算する。前提は「1トークンは1バイト以上」と「説明は 4,096 トークン以内」で、公式の保証はない。変換後の出力の形は最大 1,009 バイト（geki）。実際の使用量が見積もりを超えたときは、超えた額をそのまま記録する。
- 入力は 65,536 バイトまで。受付が通す最大の入力は、実測で mail 33,314・seisaku 49,852・youroku 33,593・geki 50,765 バイト。検索しない依頼では、Haiku の単価が上がる10万トークンには届かない。

## 公式 SDK を使わない理由

`@anthropic-ai/sdk` は入れず、Gemini と同じ通信層（`provider-http.ts`）を使う。

- SDK はキーを文字列で持ち続け、失敗すると自動で2回まで再送する。ここでは、キーを送信の直前にだけ取り出し（`ProviderApiKey`）、受付が不明な要求を再送しない。
- 応答の大きさの上限、リダイレクトを追わない、期限と中断の扱いを、2つの事業者で同じにできる。

通信層は、送信・期限・中断・上限つきの読み取りを持つ。事業者ごとの違い（宛先、ヘッダー、本文、応答の読み方、失敗の分類）は各 Adapter が渡す。Gemini の挙動は変えていない（HIRANO-813 の時点で、`tests/gemini-*.test.mjs` の34件が変更なしで通った）。

## 公式の仕様との照合

- 公式文書（2026-12-28 に取得）：[Errors](https://platform.claude.com/docs/en/api/errors)、[Rate limits](https://platform.claude.com/docs/en/api/rate-limits)、[Structured outputs](https://platform.claude.com/docs/en/build-with-claude/structured-outputs)、[Messages](https://platform.claude.com/docs/en/api/messages/create)、[Versioning](https://platform.claude.com/docs/en/api/versioning)、[Pricing](https://platform.claude.com/docs/en/about-claude/pricing)。
- 公式 SDK `@anthropic-ai/sdk` 1.25.0 の型定義（既定の版は同じ 2026-10-21）。作業用の場所に展開し、型検査だけに使った。依存には入れていない。
  - `claudeRequestBody` の戻り値は、`null`（出力の形を変換できないとき）を除き、`readonly` を外せば `MessageCreateParamsNonStreaming` に代入できる（SDK の型は書き換えられる配列を求める）。`max_tokens` を抜いた形は型エラーになる。
  - 終了理由の型 `StopReason` の8種類のうち、5種類を上の表で扱う。残り（`stop_sequence`・`tool_use`・`pause_turn`）は、使っていない機能のものなので `provider_result_invalid`。検索するときの `pause_turn` だけは続きを頼む（[HIRANO-642](hirano642-web-search.md)）。
  - 429 の `error_code` を型の一覧（Messages の文書のエラーの一覧と同じ）と照らし、`contract_spend_limit_reached` の分類漏れを見つけて直した。

## 試験

- `tests/claude-text-adapter.test.mjs`：要求の形、終了理由、使用量、失敗の分類、期限・中断、出力の形の変換、4機能の実行。`globalThis.fetch` を呼んだら失敗する。キーと入力が結果とログに出ないことも確かめる。
- `tests/claude-cost.test.mjs`：手計算との一致、上限の見積もり、受付が通す最大の入力の大きさ。
- `apps/api/tests/ai-claude-runs.test.mjs`：受付から精算まで。園のキーだけで送る、失敗ごとの Run・クレジット・原価・キーの状態、本番の環境では開かない。

## HIRANO-610 で確かめること

- 使うモデル、`effort`、思考の余裕（4,096）。
- 生成にかかる時間。Claude への送信の期限は100秒だが、受付直後の実行は `waitUntil` で動き、Cloudflare が応答から30秒で打ち切る（`docs/recovery.md`）。途中で切れると、事業者側で課金されても結果を失う。30秒に収まらない機能（長い劇など）は、開く前に実行の置き場所（Queues など）か出力の上限を見直す。毎時の定期処理も、1件ずつ最大50件を送るので、時間の上限に収まるかを見る。Gemini の90秒にも同じ問題がある。
- 実際の応答が上の分類と合うか。Claude の管理画面で、園の契約者に入力と結果が見えないか。
- 園の設定が原因で毎回 400 になる場合の扱い。今は「入力の誤り」になり、園長に何も出ない（HIRANO-828）。
  - Claude Opus 5.6 は30日のデータ保存が条件で、保存しない契約の組織では使えない。
  - 1つのワークスペースに限らない、組織全体のキーは、ワークスペースを指定するヘッダーが要る。そのままでは確認も生成も失敗する見込み。
  - 組織が止められている（`organization_on_hold`）、推論の場所の指定が要る（`inference_geo_required`）。
