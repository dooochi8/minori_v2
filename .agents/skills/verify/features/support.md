---
feature: support
screens: support
---

# サポート（問い合わせ先）

利用者は、ログインしていなくても `/support` を開き、問い合わせ先のメールアドレス、返答の目安（通常2営業日以内を目安、即時の対応は約束しない）、メールに書いてほしいこと（園名・端末・いつ何をしたか、子どもの個人情報を書かない注意）、アカウントの削除の案内、利用規約とプライバシーポリシーへのリンクを見る。問い合わせはメールで受け、フォームは持たない。アドレスは `apps/client/app/support/contact.ts` だけに書き、規約とポリシーも同じ値を読む。

## Sub-features

- `support-page` 見出し「サポート」、区画「お問い合わせ先」「メールに書いてほしいこと」「アカウントの削除」「規約とポリシー」、末尾にリンク「ログイン画面へ」「ホームへ」（iOS のアプリには戻るボタンがないため）。ログイン状態の確認（`GET /api/auth/get-session`）を呼ばない。
- `support-mail` リンク「メールで問い合わせる」は、件名「minori へのお問い合わせ」と、項目（園名・お使いの端末・いつ・どの画面で・何をしたか・表示されたメッセージ）と個人情報の注意を本文に入れた `mailto:` を開く。
- `support-entry-points` `/login` と `/register` の紹介文の下の「困ったときはサポートへ」、`/settings` のカード「サポート」のリンク「サポートを開く」から届く。

## How to get to it (user POV)

- 未ログインで `/support` を直接開く（App Store のサポート URL）。
- `/login`・`/register` のリンク「サポート」。
- ログイン後、`/settings` のカード「サポート」のリンク「サポートを開く」。

## Driving it with verify-app

Preconditions:

- `seed-user --verified --garden 検証ひまわり園 --role owner` 済み（suite は自動で作る）。

- **導線とページ。** `node scripts/verify-app.mjs run support-entry`。未ログインのスマホ幅（390px）と PC 幅（1280px）で `/support` を開き、ログイン・登録の画面のリンク「サポート」、ログイン後の設定のリンク「サポートを開く」から `/support` に着くこと、`mailto:` の宛先・件名・本文、規約・ポリシー・設定へのリンク、横にはみ出さないこと、コンソールエラーと 400 以上の応答がないことを確かめる。

## Gotchas

- `mailto:` を実際に開くとメールアプリが起動するので、シナリオはリンクの `href` を読んで確かめ、押さない。
- ログイン・登録の画面の「サポート」は同じタブで開く（iOS のアプリでは、`target="_blank"` のリンクを Capacitor 8.5 の `WebViewDelegationHandler.swift` の `createWebViewWith` が `UIApplication.shared.open` へ渡し、アプリ内の画面として開かないため）。入力中の内容や2段階認証の途中の状態は消える。
- 文言の単体の確かめは `tests/support-page.test.mjs`（アドレスが contact.ts の1か所だけにあることも）。
