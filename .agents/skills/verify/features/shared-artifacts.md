---
feature: shared-artifacts
screens: shared, shared-artifact
---

# 園の共有（一覧と詳細）

職員は表示中の園で共有された成果物を新しい順に一覧し、1件を開いて項目ごとに読み、コピーする。公開範囲はサーバーが判定し、「園長（管理者）と副管理者のみ」の共有は owner・admin と作成者本人だけに返る。在籍中の作成者は自分の共有を解除できる。

## Sub-features

- `shared-list` 見出し「園の共有」「共有された成果物」の一覧（`aria-label="園の共有一覧"`）。各項目に公開範囲（「園全員」「園長（管理者）と副管理者のみ」）、作成者名または「退園済み」「退会済み」、「自分の共有」。20件ずつ、ボタン「さらに読み込む」で続き。
- `shared-states` 0件の「まだ共有はありません」とホームへ進むリンク「ホームでAI Appを選ぶ」、読込中、接続失敗、権限なしの表示と「もう一度取得する」。
- `shared-detail` `/shared/:shareId?organizationId=…` の詳細。見出し「共有された内容」に項目ごとの本文、グループ「コピー」の各項目のコピーと「すべてコピー」。元の会話・入力・AI結果へのリンクは出さない。
- `shared-revoke` 作成者本人だけに出る「共有の解除」。ボタン「共有を解除」→「解除する」で解除し、「共有を解除しました」。

## How to get to it (user POV)

- ナビ「園の共有」を選ぶ（サイドバーと下部ナビの両方）。
- 一覧の項目から詳細を開く。
- 共有はメール返信・製作レシピ・指導要録の下書きエディタの「園内に共有」「管理者に共有」で作る。

## Driving it with verify-app

Preconditions:

- `launch --synthetic` のrun。利用者と園はシナリオが作る（owner と member の2人を同じ園に入れる）。

- **一覧の到達。** `node scripts/verify-app.mjs run screens-smoke`。`shared` のタイトルとスクリーンショットを残す。seed した園には共有がないため「まだ共有はありません」になる。
- **公開範囲と解除。** `node scripts/verify-app.mjs run shared-artifacts-visibility`。owner が mail を生成して「管理者に共有」、member が mail を生成して「園内に共有」する。member の `shared` には自分の「園全員」の共有だけが並び、owner の「園長（管理者）と副管理者のみ」の共有は出ない。owner の `shared` には両方が並ぶ。member の項目から `shared-artifact` を開くと「件名」「本文」の見出しで本文が出て、JSONや内部IDは出ず、AI結果へのリンクもない。「件名をコピー」で「件名をコピーしました。」。member が「共有を解除」→「解除する」で「共有を解除しました」、member と owner の一覧から消える。0件になった member の一覧から「ホームでAI Appを選ぶ」でホームの AI App 一覧（`/#apps-title`）へ進める。owner は member の共有に「共有の解除」を持たない。

## Gotchas

- `screens-smoke` はパラメータ付きの `/shared/:shareId` を開かない。
- 公開範囲の判定はサーバーにある。UIで隠しているだけかを確かめるには、member の一覧で owner の管理者限定共有が**返ってこない**ことを見る（項目数で確かめる）。
- 合成Providerの mail は件名が同じ「園庭開放の中止について」になる。項目は作成者名と公開範囲で見分ける。
- 「退園済み」の表示は退園の操作が画面にないため、シナリオでは作らない。表示の対応はモデルの試験（`tests/shared-artifacts.test.mjs`）で確かめる。
