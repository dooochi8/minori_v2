---
feature: auth
screens: login, register, verify-email
---

# 認証（登録・メール確認・ログイン）

利用者はメールアドレスとパスワードでアカウントを作り、メール確認のあとログインする。未確認のアカウントはログインできず、Session Cookie も発行されない。ログイン済みのブラウザで `/login` を開くと、ログアウトと全Session失効の操作が出る。

## Sub-features

- `auth-register` 登録フォームで確認待ちアカウントを作り、受付を `role=status` で示す。
- `auth-register-invalid` 不正なメール形式を `role=alert` で拒否し、受付を出さない。
- `auth-login-unverified` 未確認アカウントのログインを403で拒否し、Cookie を発行しない。
- `auth-login` 確認済みアカウントでログインし、`/login` に「SIGNED IN」とお名前を表示する。
- `auth-signout` 「この端末からログアウト」「すべてのSessionを失効」でSessionを終える。
- `auth-verify-email` 確認リンクの `/verify-email` で確認を完了する。

## How to get to it (user POV)

- 未ログインで `/` を開き、リンク「ログイン」または「アカウントを作成」を選ぶ。
- `/login` のリンク「新規登録」、`/register` のリンク「ログイン」で行き来する。
- 確認メールのリンクから `/verify-email` を開く（ローカルでは `launch --synthetic` の受信箱から得る）。

## Driving it with verify-app

Preconditions:

- `node scripts/verify-app.mjs doctor` がすべて OK。
- 確認済みの利用者が必要な操作は、先に `node scripts/verify-app.mjs seed-user --verified` を実行する。

- **登録と未確認拒否。** `node scripts/verify-app.mjs run auth-register-unverified`。`register › ボタン「確認待ちアカウントを作成」`で登録API 202、`role=status` に「登録を受け付けました」。続く `login › ボタン「ログイン」`で403、`role=alert` が出て、名前に `session` を含む Cookie が0件。
- **確認済みログイン。** `seed-user --verified` のあと `node scripts/verify-app.mjs run home-signed-in`。ログインAPI 200、`/login` に「SIGNED IN」が出る。
- **メール確認。** `node scripts/verify-app.mjs launch --synthetic` のあと `node scripts/verify-app.mjs run auth-verify-email`。`register › ボタン「確認待ちアカウントを作成」`で202。受信箱の確認リンクで `verify-email › ボタン「メールアドレスを確認する」`を押すと200、`role=status` に「確認が完了しました」、Session Cookie は0件。同じTokenの再利用は4xx。続く `login › ボタン「ログイン」`で200。
- **不正なメール。** シナリオは未作成。`/register` で `getByLabel("メールアドレス")` に `invalid-email` を入れて送信すると、`role=alert` が「メールアドレスの形式を確認してください。」になり、`role=status` は0件。

## Gotchas

- ログインに成功しても `/login` から自動では移動しない。ホームへはリンク「minori」で進む。
- 未確認ログインの403はブラウザのコンソールに「Failed to load resource」として出る。コンソールエラー件数だけで失敗と判断しない。
- メール確認は通常の `launch`（配送 `unavailable`）では完了できない。`--synthetic` のrunだけが受信箱に確認リンクを書く。`seed-user --verified` はローカルD1を直接更新する前提データであり、`auth-verify-email` の証跡にしない。
- 確認リンクのTokenは1回だけ使える。シナリオを途中からやり直すときは新しい利用者で登録する。証跡のURLではTokenを `redacted` に置き換える。
- ボタン「ログイン」は送信中に「ログインしています…」へ変わる。名前は `exact: true` で指定する。
