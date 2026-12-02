---
feature: ai-results
screens: runs, run
---

# AI結果（履歴と詳細）

利用者は自分の園のAI実行履歴を一覧し、機能と状態で絞り込み、詳細を開く。精算が確認できた結果だけを入力画面へ明示的に取り込める。

## Sub-features

- `runs-list` 見出し「AI結果」「最近の実行」の一覧。ボタン「最新の履歴を取得」。
- `runs-filter` 機能×状態の絞り込みとボタン「絞り込みを解除」。読込済みの範囲を絞り込む。
- `runs-empty` 履歴が0件のときの表示と、失敗時の「もう一度取得する」。
- `run-detail` `/runs/:runId` の詳細。園の確認（`aria-label="対象の園"`）と「園情報を再取得する」。

## How to get to it (user POV)

- ナビ「AI結果」を選ぶ。
- 一覧の項目から詳細を開く。

## Driving it with verify-app

Preconditions:

- `seed-user --verified --garden 検証ひまわり園 --role owner` 済み。

- **一覧の到達。** `node scripts/verify-app.mjs run screens-smoke`。`runs` のタイトルとスクリーンショットを残す。seed した園には実行がないため、0件の表示になる。
- **一覧と詳細。** `launch --synthetic` のrunで `node scripts/verify-app.mjs run ai-mail-generate`。生成した実行が `runs` の「AI実行履歴」に並び、項目から `run` を開くと「結果本文」に合成Providerの出力が「件名」「本文」の見出しつきで出る。JSONの記号と内部の参照ID（`local-result:…`）は出ない。通常の `launch` では実行を作れないため、`run` 画面は未対応と報告する。

## Gotchas

- `screens-smoke` はパラメータ付きの `/runs/:runId` を開かない。
- 履歴の前提データ（実行・精算）は D1 の複数表にまたがる。`seed-user` は作らない。
