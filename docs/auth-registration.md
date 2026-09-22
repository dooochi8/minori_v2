# Webメール＋パスワード登録

HIRANO-386では、Better Auth `1.7.5`のメール＋パスワード登録をCloudflare Workers／D1へ接続する。独自のpassword hash、Session token、確認tokenは実装しない。

## 公開境界

- `POST /api/auth/sign-up/email`だけを登録入口として公開する。共有契約で入力を検証し、Better Authへ渡した後の応答は確認待ち状態だけに縮約する。
- `emailAndPassword.requireEmailVerification: true`と`autoSignIn: false`を併用する。登録時のユーザーは`email_verified = false`で、SessionとCookieを発行しない。
- 通常業務APIとOrganization plugin経路は、Better Authが復元したSessionに加えて`user.emailVerified === true`を再検査する。Organization経路は確認済みでもHIRANO-374の招待・承認認可が入るまで公開せず、plugin側の園作成も常に拒否する。
- verify-emailの公開完了はHIRANO-387、sign-in、get-session、sign-outはHIRANO-388へ分ける。このIssueではBetter Auth本体への統合試験で未確認sign-in拒否を確認する。
- Google／Apple、OAuth Provider、iOS transportは対象外。

## メール配送

実メールproviderは未設定である。通常runtimeには`sendVerificationEmail`を渡さず、画面は確認メールを「送信済み」と表示しない。再送入口は`503 EMAIL_DELIVERY_UNAVAILABLE`を返す。

試験だけは外部通信をしないin-memory adapterを注入し、合成メールアドレスへ生成される確認URLを捕捉する。token、URL、password、Session cookieはログへ出さない。

## Secrets

`AUTH_SECRET`は32文字以上のランダム値をCloudflare Secretとして設定する。値をGit、Issue、ログへ記録しない。

ローカルでは`apps/api/.dev.vars.example`を`apps/api/.dev.vars.development`へ複製し、値は各開発者の環境だけで設定する。本番は次のSecret名をWranglerで登録する。

```sh
wrangler secret put AUTH_SECRET
```

通常のローカル起動とWorker dry-runは、どちらも`wrangler.dev.jsonc`の`development`環境を使う。D1／R2は`remote: false`のため、`pnpm dev:api`からremote resourceへ接続しない。ローカルD1へmigrationを適用後、別terminalの`pnpm dev:web`から`/api` proxy経由で登録を試せる。

Node上でHonoとD1を組み合わせる試験に加えて、Wranglerが生成した実Worker bundleをworkerd上のMiniflareで起動し、登録202、未確認user、Session非作成まで検証する。

## 根拠

- [Better Auth Email](https://better-auth.com/docs/concepts/email)
- [Better Auth Options](https://better-auth.com/docs/reference/options)
- [Better Auth Basic Usage](https://better-auth.com/docs/basic-usage)
- [Cloudflare Workers Best Practices](https://developers.cloudflare.com/workers/best-practices/workers-best-practices/)
