---
feature: garden-admin
screens: members, invitation
---

# 園の管理と招待

owner と admin は「園の管理」でメンバーと招待履歴を見て、メールアドレスを指定して招待を送る。招待は再送・取消でき、招待された人は招待リンク `/invitation/:invitationId` から受け入れる。member には管理画面を見せない。

## Sub-features

- `members-list` 見出し「メンバー」の一覧。owner は「退会」できない。
- `members-invite` 見出し「メンバーを招待」のフォームとボタン「招待を送信」。
- `members-invitations` 見出し「招待履歴」の一覧とボタン「再送」「取消」（取消はブラウザの確認ダイアログ）。
- `members-forbidden` member には `role=alert`「園の管理画面はownerまたはadminのみ利用できます。」。
- `invitation-accept` 招待リンクで見出し「園への招待があります」とボタン「招待を受け入れる」。別メール・期限切れ・取消済みは受け入れられない。

## How to get to it (user POV)

- ナビ「園の管理」を選ぶ。
- 招待メールのリンク（`/invitation/<id>#token=...`）を開く。ローカルはメール配送が `unavailable` のため、リンクは API の応答や D1 からは得られない。

## Driving it with verify-app

Preconditions:

- owner: `seed-user --verified --garden 検証ひまわり園 --role owner`。
- member の拒否を見るときは別の利用者を `--role member` で seed する（`--garden` は新しい園を作るため、同じ園に入れる操作は未対応）。

- **管理画面。** シナリオは未作成。owner でログインし、ナビ「園の管理」で見出し「園の管理」「メンバー」「招待履歴」が見えることを `step` で残す。
- **member の拒否。** member でログインして `/members` を開き、`role=alert` の文言を確かめる。

## Gotchas

- 招待の受け入れには招待Tokenが必要で、ローカルの画面操作だけでは手に入らない。招待E2EはHIRANO-421の手順（ローカル受信先）に従い、ここでは未対応と報告する。
- `seed-user --garden` は呼ぶたびに新しい園を作る。同じ園に複数人を入れる前提データは未対応。
- 取消の確認はネイティブの `confirm`。Playwright では `page.once("dialog", ...)` で受ける。
