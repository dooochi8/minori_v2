---
feature: settings-usage
screens: settings, usage
---

# 設定と利用状況

設定では、プロフィールの確認、表示テーマ（ライト・ダーク・端末に合わせる）の切り替え、ログアウトを行う。owner と admin は設定から「園の利用状況」へ進み、当月のクレジットと原価を見る。

## Sub-features

- `settings-profile` 見出し「プロフィール」。
- `settings-theme` 見出し「表示テーマ」の選択。再読込後も保たれる。
- `settings-signout` 見出し「ログアウト」。
- `settings-usage-link` owner・admin にだけ見出し「園の利用状況」を表示する。
- `usage-view` `/usage` の見出し「利用状況」「利用者クレジット」「原価」。記録がなければ「この園では今月まだ AI App が使われていません」と、ホームへ進むリンク「AI App を選ぶ」。ボタン「最新の記録を取得」。

## How to get to it (user POV)

- ナビ「設定」、または上部バーの `aria-label="設定を開く"`。
- 設定の「園の利用状況」から利用状況へ進む。

## Driving it with verify-app

Preconditions:

- `seed-user --verified --garden 検証ひまわり園 --role owner` 済み。

- **設定へ移動。** `node scripts/verify-app.mjs run home-signed-in`。ナビ「設定」で見出し「設定」まで進む。
- **利用状況の到達。** `node scripts/verify-app.mjs run screens-smoke`。`usage` のタイトルとスクリーンショットを残す。
- **記録がない月。** `node scripts/verify-app.mjs run usage-empty`。シナリオが新しい園の owner を作り、設定から利用状況へ進んで空の状態と「AI App を選ぶ」からホームへの移動を残す。
- **テーマ。** シナリオは未作成。「表示テーマ」で選んだあと再読込し、選択が保たれることを `step` で残す。

## Gotchas

- 利用状況は owner・admin のみ。member で開くと権限不足の表示になる。
- テーマは `localStorage` の `minori:theme` に保存される。新しいブラウザコンテキストでは初期値（端末に合わせる）に戻る。
