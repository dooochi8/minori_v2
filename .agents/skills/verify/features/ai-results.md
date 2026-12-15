---
feature: ai-results
screens: runs, run
---

# AI結果（履歴と詳細）

利用者は自分の園のAI実行履歴を一覧し、機能・期間・状態で絞り込み、詳細を開く。精算が確認できた結果だけを入力画面へ明示的に取り込める。

## Sub-features

- `runs-list` 見出し「AI結果」「最近の実行」の一覧。ボタン「最新の履歴を取得」。行には AI App の名前の下に、本人の入力から作った見出し（製作レシピなら「素材 / 対象年齢 / 季節」）が出る。入力の保持期限を過ぎた行は見出しなしで出る。
- `runs-filter` AI App・開始日・終了日・処理状態の絞り込みとボタン「絞り込みを解除」。AI App と期間はサーバーへ問い合わせ、処理状態は読込済みの範囲を絞り込む。開始日が終了日より後なら問い合わせずに「期間を確認してください」を出す。
- `runs-organize` 各行のボタン「タイトルを変更」「ピン留め」「アーカイブ」と、表示する履歴（通常の履歴・アーカイブ）の選択。タイトルは1〜80文字、ピン留めは先頭に更新順で並び、外すと元の位置に戻る。アーカイブは通常の一覧から外れ、「アーカイブから戻す」で戻る。
- `runs-empty` 履歴が0件のときの「まだAI結果がありません」と、ホームへ進むリンク「ホームでAI Appを選ぶ」。失敗時の「もう一度取得する」。
- `runs-export` 見出し「自分の履歴を書き出す」と形式（Markdown・JSON）とボタン「書き出す」。選んだ園の本人の実行・結果・下書き・自分の共有をファイルに保存する。シナリオは `data-export`（[garden-admin](garden-admin.md)）。
- `run-detail` `/runs/:runId` の詳細。園の確認（`aria-label="対象の園"`）と「園情報を再取得する」。園の指定（`organizationId`）がなく所属が1園なら、その園で開く。結果を出せない状態（園の指定なし・所属外・結果なし・権限なし・接続失敗）でも、見出し「AI結果の詳細」とリンク「← AI結果の一覧へ戻る」を出す。結果を出せるときは、状態の下に「更新日時」、結果の下に見出し「入力内容」（入力フォームと同じラベル）を出す。精算済みの文章の結果には、その App の画面でその結果を開くリンクが出る（製作レシピ・指導要録は「下書きの編集・共有へ進む」、メール返信・劇脚本メーカーは「この結果を編集する」）。ぬりえ・イラストは App の画面に下書きと共有がないため、リンクを出さない。

## How to get to it (user POV)

- ナビ「AI結果」を選ぶ。
- 一覧の項目から詳細を開く。

## Driving it with verify-app

Preconditions:

- `seed-user --verified --garden 検証ひまわり園 --role owner` 済み。

- **一覧の到達。** `node scripts/verify-app.mjs run screens-smoke`。`runs` のタイトルとスクリーンショットを残す。seed した園には実行がないため、0件の表示と「ホームでAI Appを選ぶ」になる。
- **一覧と詳細。** `launch --synthetic` のrunで `node scripts/verify-app.mjs run ai-mail-generate`。生成した実行が `runs` の「AI実行履歴」に並び、項目から `run` を開くと「結果本文」に合成Providerの出力が「件名」「本文」の見出しつきで出る。JSONの記号と内部の参照ID（`local-result:…`）は出ない。通常の `launch` では実行を作れないため、`run` 画面は未対応と報告する。
- **詳細のエラーからの復帰。** `node scripts/verify-app.mjs run ai-run-detail-recovery`。シナリオが利用者と園を作り、存在しない結果を園の指定なし（所属1園・2園）と所属外の園の指定で開き、どの状態からも「← AI結果の一覧へ戻る」で `runs` に戻れることを確かめる。
- **絞り込み。** `launch --synthetic` のrunで `node scripts/verify-app.mjs run ai-runs-filter`。メールを1件生成してから `runs` で AI App と期間を変え、履歴の問い合わせ（`GET …/ai-runs`）に `feature`・`from`・`to`（JSTの0時をUTCで表したdate-time）が付くこと、0件の表示、期間の順序の誤り、解除を確かめる。

- **行の見分けと詳細からの導線。** `launch --synthetic` のrunで `node scripts/verify-app.mjs run ai-runs-identify`。シナリオが同じ園の実行者と同僚を作り、製作レシピを違う入力で2回生成してから、`runs` の2行を見出しで選び分け、`run` の「更新日時」「入力内容」とリンク「下書きの編集・共有へ進む」、進んだ先の `seisaku` の下書きと共有のボタンを確かめる。最後に同僚でログインし、一覧と詳細の API と画面に実行者の結果と入力が出ないことを確かめる。
- **タイトル・ピン留め・アーカイブ。** `launch --synthetic` のrunで `node scripts/verify-app.mjs run ai-runs-organize`。メールを2件生成し、空白だけのタイトルは送らずに止まること、タイトルの保存、2件目のピン留めで先頭へ移り外すと元の順に戻ること、アーカイブで通常の一覧から消え「アーカイブ」の表示（`archived=true`）に並び、戻すと元の位置に戻ることを確かめる。

## Gotchas

- `screens-smoke` はパラメータ付きの `/runs/:runId` を開かない。
- 履歴の前提データ（実行・精算）は D1 の複数表にまたがる。`seed-user` は作らない。
- 合成Providerは入力に関係なく機能ごとの固定の文面を返す。結果本文で行を見分ける検証には使えないため、見分けは入力の見出しで確かめる。
