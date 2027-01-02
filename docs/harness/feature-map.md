# 機能マップ

利用者から見た画面・UI要素の一覧。エージェントと人間は、画面を `画面ID`（例 `mail`）、要素を `画面ID › 種類「名前」`（例 `login › ボタン「ログイン」`）で指す。

このファイルは `node scripts/feature-map.mjs --write` が生成する。手で編集しない。元データは `apps/client/app/routes.ts`、`apps/client/app/app-shell.tsx`、`apps/client/app/app-navigation.ts`、`packages/contracts/src/feature-manifest.ts`、`.agents/skills/verify/features/*.md`。ずれは `tests/feature-map.test.mjs` が検出する。各画面の操作手順は検証レシピ（[一覧](../../.agents/skills/verify/features/README.md)）を参照する。

抽出するのはソースに直書きされた文字列だけ。状態や変数で変わる文言は含まない。実画面の名前は検証時にアクセシビリティツリーで確かめる。

## 画面一覧

| 画面ID | パス | タイトル | Manifest | 検証レシピ |
|---|---|---|---|---|
| `home` | `/` | ホーム \| minori | — | [garden-application](../../.agents/skills/verify/features/garden-application.md)、[home-shell](../../.agents/skills/verify/features/home-shell.md) |
| `login` | `/login` | ログイン \| minori | — | [auth](../../.agents/skills/verify/features/auth.md) |
| `register` | `/register` | アカウント登録 \| minori | — | [auth](../../.agents/skills/verify/features/auth.md) |
| `settings` | `/settings` | 設定 \| minori | — | [settings-usage](../../.agents/skills/verify/features/settings-usage.md) |
| `usage` | `/usage` | 利用状況 \| minori | — | [settings-usage](../../.agents/skills/verify/features/settings-usage.md) |
| `members` | `/members` | 園の管理 \| minori | — | [garden-admin](../../.agents/skills/verify/features/garden-admin.md) |
| `ops` | `/ops` | ページが見つかりません \| minori | — | [garden-application](../../.agents/skills/verify/features/garden-application.md)、[ops-console](../../.agents/skills/verify/features/ops-console.md) |
| `garden-application` | `/garden-application` | 園の新設申請 \| minori | — | [garden-application](../../.agents/skills/verify/features/garden-application.md) |
| `invitation` | `/invitation/:invitationId` | 園への招待 \| minori | — | [garden-admin](../../.agents/skills/verify/features/garden-admin.md) |
| `mail` | `/ai/mail` | メール返信 \| minori | `mail` | [ai-compose](../../.agents/skills/verify/features/ai-compose.md) |
| `seisaku` | `/ai/seisaku` | 製作レシピ \| minori | `seisaku` | [ai-compose](../../.agents/skills/verify/features/ai-compose.md) |
| `nurie` | `/ai/nurie` | ぬりえ \| minori | `nurie` | [ai-compose](../../.agents/skills/verify/features/ai-compose.md) |
| `illust` | `/ai/illust` | イラスト \| minori | `illust` | [ai-compose](../../.agents/skills/verify/features/ai-compose.md) |
| `youroku` | `/ai/youroku` | 指導要録 \| minori | `youroku` | [ai-compose](../../.agents/skills/verify/features/ai-compose.md) |
| `geki` | `/ai/geki` | 劇脚本メーカー \| minori | `geki` | [ai-compose](../../.agents/skills/verify/features/ai-compose.md) |
| `kotoba` | `/ai/kotoba` | モンテ流言葉変換 \| minori | `kotoba` | [ai-compose](../../.agents/skills/verify/features/ai-compose.md) |
| `otayori` | `/ai/otayori` | お便り \| minori | `otayori` | [ai-compose](../../.agents/skills/verify/features/ai-compose.md) |
| `denwa` | `/ai/denwa` | 保護者電話対応 \| minori | `denwa` | [ai-compose](../../.agents/skills/verify/features/ai-compose.md) |
| `hiyari` | `/ai/hiyari` | ヒヤリハット報告 \| minori | `hiyari` | [ai-compose](../../.agents/skills/verify/features/ai-compose.md) |
| `asobi` | `/ai/asobi` | 保育あそび提案 \| minori | `asobi` | [ai-compose](../../.agents/skills/verify/features/ai-compose.md) |
| `hattatsu` | `/ai/hattatsu` | 発達特性サポート \| minori | `hattatsu` | [ai-compose](../../.agents/skills/verify/features/ai-compose.md) |
| `ehon` | `/ai/ehon` | 絵本ソムリエ \| minori | `ehon` | [ai-compose](../../.agents/skills/verify/features/ai-compose.md) |
| `image-prep` | `/image-prep` | 画像を準備 \| minori | — | [ai-compose](../../.agents/skills/verify/features/ai-compose.md) |
| `runs` | `/runs` | AI結果 \| minori | — | [ai-results](../../.agents/skills/verify/features/ai-results.md) |
| `run` | `/runs/:runId` | AI結果の詳細 \| minori | — | [ai-results](../../.agents/skills/verify/features/ai-results.md) |
| `shared` | `/shared` | 園の共有 \| minori | — | [shared-artifacts](../../.agents/skills/verify/features/shared-artifacts.md) |
| `shared-artifact` | `/shared/:shareId` | 共有された成果物 \| minori | — | [shared-artifacts](../../.agents/skills/verify/features/shared-artifacts.md) |
| `verify-email` | `/verify-email` | メールアドレスの確認 \| minori | — | [auth](../../.agents/skills/verify/features/auth.md) |
| `legal` | `/legal/:document` | 利用規約とプライバシーポリシー \| minori | — | [auth](../../.agents/skills/verify/features/auth.md) |
| `support` | `/support` | サポート \| minori | — | [support](../../.agents/skills/verify/features/support.md) |
| `not-found` | `/*` | ページが見つかりません \| minori | — | [home-shell](../../.agents/skills/verify/features/home-shell.md) |
| `shared-form` | `/ai/shared-form`（開発ビルドのみ） | 共通フォーム \| minori | — | [ai-compose](../../.agents/skills/verify/features/ai-compose.md) |

## ナビゲーション

- メインナビゲーション: 「ホーム」→ `/`、「園の管理」→ `/members`（園長・副管理者のみ）、「AI結果」→ `/runs`、「園の共有」→ `/shared`、「設定」→ `/settings`
- モバイルナビゲーション: 「ホーム」→ `/`、「園の管理」→ `/members`（園長・副管理者のみ）、「AI結果」→ `/runs`、「園の共有」→ `/shared`、「設定」→ `/settings`

## Feature Manifest

| featureId | 名前 | ルート | UI | runnable | 画面 |
|---|---|---|---|---|---|
| `mail` | メール返信 | `/ai/mail` | form | false | `mail` |
| `seisaku` | 製作レシピ | `/ai/seisaku` | form | false | `seisaku` |
| `nurie` | ぬりえ | `/ai/nurie` | form | false | `nurie` |
| `illust` | イラスト | `/ai/illust` | form | false | `illust` |
| `unlimited` | minori AI | `/ai/unlimited` | chat | false | なし |
| `youroku` | 指導要録 | `/ai/youroku` | form | false | `youroku` |
| `geki` | 劇脚本メーカー | `/ai/geki` | form | false | `geki` |
| `otayori` | お便り | `/ai/otayori` | form | false | `otayori` |
| `denwa` | 保護者電話対応 | `/ai/denwa` | form | false | `denwa` |
| `hiyari` | ヒヤリハット報告 | `/ai/hiyari` | form | false | `hiyari` |
| `asobi` | 保育あそび提案 | `/ai/asobi` | form | false | `asobi` |
| `hattatsu` | 発達特性サポート | `/ai/hattatsu` | form | false | `hattatsu` |
| `ehon` | 絵本ソムリエ | `/ai/ehon` | form | false | `ehon` |
| `kotoba` | モンテ流言葉変換 | `/ai/kotoba` | form | false | `kotoba` |

## 検出事項

- Feature Manifest の unlimited（/ai/unlimited）に対応する画面がない

## 画面ごとのUI要素

### `home` — ホーム | minori

- パス: `/`
- 説明: minoriのAI Appホーム
- モジュール: `apps/client/app/routes/home.tsx`
- 専用部品: `apps/client/app/home-favorites/components.tsx`、`apps/client/app/home-notice/components.tsx`、`apps/client/app/home-quick/components.tsx`、`apps/client/app/home-recent-runs/components.tsx`、`apps/client/app/home-week/components.tsx`
- 共通部品: `apps/client/app/account-deletion/components.tsx`、`apps/client/app/app-shell.tsx`、`apps/client/app/app-update/update-required-gate.tsx`、`apps/client/app/brand-mark.tsx`、`apps/client/app/consent/components.tsx`、`apps/client/app/garden-applications/components.tsx`、`apps/client/app/garden-selector.tsx`、`apps/client/app/line-icon.tsx`、`apps/client/app/maintenance/maintenance-screen.tsx`、`apps/client/app/nav-icon.tsx`、`apps/client/app/phrase-text.tsx`、`apps/client/app/screen-transition.tsx`、`apps/client/app/skipped-rows-note.tsx`
- 見出し: `おかえりなさい。`、`すぐ使う`、`画像の準備`、`今週できたAI結果`、`最近のAI結果`、`使いたいサポートを選ぶ`
- ボタン: `お気に入り`、`もう一度取得する`
- ラベル: —
- aria-label: `AI結果をすべて見る`
- リンク先: `/image-prep`、`/runs`

### `login` — ログイン | minori

- パス: `/login`
- 説明: minoriへ安全にログインします
- モジュール: `apps/client/app/routes/login.tsx`
- 専用部品: `apps/client/app/login-friends/friend-bodies.tsx`、`apps/client/app/login-friends/login-friends.tsx`
- 共通部品: `apps/client/app/account-deletion/components.tsx`、`apps/client/app/app-shell.tsx`、`apps/client/app/app-update/update-required-gate.tsx`、`apps/client/app/brand-mark.tsx`、`apps/client/app/consent/components.tsx`、`apps/client/app/line-icon.tsx`、`apps/client/app/maintenance/maintenance-screen.tsx`、`apps/client/app/nav-icon.tsx`、`apps/client/app/phrase-text.tsx`、`apps/client/app/support/support-note.tsx`、`apps/client/app/two-factor/components.tsx`
- 見出し: `ことばを育てる場所へ、 おかえりなさい。`、`さん`、`ログイン`、`ログイン状態を確認しています…`、`端末の下書きを確認できません`
- ボタン: `この端末からログアウト`、`すべての端末からログアウト`、`もう一度確認する`
- ラベル: `パスワード`、`メールアドレス`、`現在のパスワード`
- aria-label: —
- リンク先: `/`、`/login`、`/register`

### `register` — アカウント登録 | minori

- パス: `/register`
- 説明: minoriのメールアドレスとパスワードによるアカウント登録
- モジュール: `apps/client/app/routes/register.tsx`
- 専用部品: —
- 共通部品: `apps/client/app/app-update/update-required-gate.tsx`、`apps/client/app/brand-mark.tsx`、`apps/client/app/check-mark.tsx`、`apps/client/app/consent/components.tsx`、`apps/client/app/maintenance/maintenance-screen.tsx`、`apps/client/app/phrase-text.tsx`、`apps/client/app/support/support-note.tsx`
- 見出し: `アカウントを作成`、`さん`、`ログインしています`、`ログイン状態を確認しています…`、`毎日のことばを、 安心して育てる。`
- ボタン: `確認メールを再送`
- ラベル: `お名前`、`パスワード`、`メールアドレス`、`利用規約とプライバシーポリシー`
- aria-label: —
- リンク先: `/`、`/login`

### `settings` — 設定 | minori

- パス: `/settings`
- 説明: minoriの表示とログイン状態の設定
- モジュール: `apps/client/app/routes/settings.tsx`
- 専用部品: `apps/client/app/ai-keys/components.tsx`、`apps/client/app/retention/components.tsx`、`apps/client/app/theme-options.tsx`
- 共通部品: `apps/client/app/account-deletion/components.tsx`、`apps/client/app/ai-keys/copy.ts`、`apps/client/app/ai-keys/status-label.tsx`、`apps/client/app/app-shell.tsx`、`apps/client/app/app-update/update-required-gate.tsx`、`apps/client/app/brand-mark.tsx`、`apps/client/app/consent/components.tsx`、`apps/client/app/consent/external-ai.tsx`、`apps/client/app/line-icon.tsx`、`apps/client/app/maintenance/maintenance-screen.tsx`、`apps/client/app/nav-icon.tsx`、`apps/client/app/passing-status.tsx`、`apps/client/app/phrase-text.tsx`、`apps/client/app/screen-transition.tsx`、`apps/client/app/support-access/grant-form.tsx`、`apps/client/app/support-access/panel.tsx`、`apps/client/app/two-factor/components.tsx`
- 見出し: `AIのAPIキー`、`サポート`、`プロフィール`、`ログアウト`、`園の利用状況`、`会話の保持期間`、`設定`、`表示テーマ`
- ボタン: `もう一度取得する`、`やめる`、`削除する`
- ラベル: `minoriのパスワード`、`のAPIキー`、`新しい保持期間`、`請求先を設定した有料のキーです。無料のキーでは、入力がGoogleの製品の改善に使われ、人が読むことがあります。`、`表示テーマを選択`
- aria-label: —
- リンク先: `/support`、`/usage`

### `usage` — 利用状況 | minori

- パス: `/usage`
- 説明: 園の当月の利用枠と原価の記録
- モジュール: `apps/client/app/routes/usage.tsx`
- 専用部品: `apps/client/app/usage/cost-lines-card.tsx`、`apps/client/app/usage/record.tsx`、`apps/client/app/usage/remaining-ring.tsx`
- 共通部品: `apps/client/app/account-deletion/components.tsx`、`apps/client/app/app-shell.tsx`、`apps/client/app/app-update/update-required-gate.tsx`、`apps/client/app/back-link.tsx`、`apps/client/app/brand-mark.tsx`、`apps/client/app/consent/components.tsx`、`apps/client/app/garden-selector.tsx`、`apps/client/app/line-icon.tsx`、`apps/client/app/maintenance/maintenance-screen.tsx`、`apps/client/app/nav-icon.tsx`、`apps/client/app/phrase-text.tsx`、`apps/client/app/screen-transition.tsx`
- 見出し: `この園では今月まだ AI App が使われていません`、`この画面では、今月の記録を表示できません`、`原価`、`今月の利用額と、止める額`、`年 月の記録`、`利用者クレジット`、`利用状況`
- ボタン: `もう一度取得する`、`やめる`、`額を変える`
- ラベル: `止める額（円）`、`知らせる額（円）`
- aria-label: —
- リンク先: `/`、`/settings`

### `members` — 園の管理 | minori

- パス: `/members`
- 説明: minoriの園メンバーと招待の管理
- モジュール: `apps/client/app/routes/members.tsx`
- 専用部品: —
- 共通部品: `apps/client/app/account-deletion/components.tsx`、`apps/client/app/app-shell.tsx`、`apps/client/app/app-update/update-required-gate.tsx`、`apps/client/app/brand-mark.tsx`、`apps/client/app/check-mark.tsx`、`apps/client/app/consent/components.tsx`、`apps/client/app/download-mark.tsx`、`apps/client/app/exports/export-panel.tsx`、`apps/client/app/garden-selector.tsx`、`apps/client/app/jelly-done-mark.tsx`、`apps/client/app/line-icon.tsx`、`apps/client/app/maintenance/maintenance-screen.tsx`、`apps/client/app/nav-icon.tsx`、`apps/client/app/passing-status.tsx`、`apps/client/app/phrase-text.tsx`
- 見出し: `メンバー`、`メンバーを招待`、`園の管理`、`招待履歴`
- ボタン: `もう一度確認する`
- ラベル: `さんの役割`、`招待先メールアドレス`、`付与する役割`
- aria-label: —
- リンク先: —

### `ops` — ページが見つかりません | minori

- パス: `/ops`
- 説明: —
- モジュール: `apps/client/app/routes/ops.tsx`
- 専用部品: `apps/client/app/ops/applications.tsx`、`apps/client/app/ops/feature-suspensions.tsx`、`apps/client/app/ops/overview.tsx`、`apps/client/app/ops/quota-grants.tsx`、`apps/client/app/ops/support-access.tsx`
- 共通部品: `apps/client/app/ai-keys/copy.ts`、`apps/client/app/ai-keys/status-label.tsx`、`apps/client/app/ai-results/run-input.tsx`、`apps/client/app/brand-mark.tsx`、`apps/client/app/check-mark.tsx`、`apps/client/app/copy-label.tsx`、`apps/client/app/jelly-done-mark.tsx`、`apps/client/app/passing-status.tsx`、`apps/client/app/phrase-text.tsx`、`apps/client/app/route-fallback.tsx`、`apps/client/app/skipped-rows-note.tsx`、`apps/client/app/text-result/components.tsx`
- 見出し: `エラー分類（ ）`、`サポート閲覧`、`ユーザーと所属`、`運営`、`運営画面の情報を取得できません`、`園`、`園の新設申請`、`画面の予期しないエラー（ ）`、`監査ログ`
- ボタン: `もう一度取得する`、`やめる`、`一時追加枠を付ける`、`開く`、`却下する`、`許可の一覧を取り直す`、`最新の情報を取得`、`取り消しを確定する`、`取り消す`、`承認して園を作る`、`承認を確定する`、`担当者コードをコピー`、`閉じる`
- ラベル: `AI App`、`一時追加枠の AI App`、`却下するときの理由（申請者に表示します）`、`最後の日（この日の終わりまで）`、`取り消す理由（監査ログに残ります）`、`職員1人あたり月に足す回数（1〜 ）`、`付ける理由（監査ログに残ります）`、`理由（監査ログに残ります）`
- aria-label: `一時追加枠の取り消しの確認`、`承認の確認`
- リンク先: `/`

### `garden-application` — 園の新設申請 | minori

- パス: `/garden-application`
- 説明: minoriで自分の園を作るための申請
- モジュール: `apps/client/app/routes/garden-application.tsx`
- 専用部品: —
- 共通部品: `apps/client/app/account-deletion/components.tsx`、`apps/client/app/app-shell.tsx`、`apps/client/app/app-update/update-required-gate.tsx`、`apps/client/app/brand-mark.tsx`、`apps/client/app/consent/components.tsx`、`apps/client/app/garden-applications/components.tsx`、`apps/client/app/line-icon.tsx`、`apps/client/app/maintenance/maintenance-screen.tsx`、`apps/client/app/nav-icon.tsx`、`apps/client/app/phrase-text.tsx`
- 見出し: `園の新設申請`
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `invitation` — 園への招待 | minori

- パス: `/invitation/:invitationId`
- 説明: minoriの園への招待を確認
- モジュール: `apps/client/app/routes/invitation.tsx`
- 専用部品: `apps/client/app/invitations/signed-out.tsx`
- 共通部品: `apps/client/app/account-deletion/components.tsx`、`apps/client/app/app-shell.tsx`、`apps/client/app/app-update/update-required-gate.tsx`、`apps/client/app/brand-mark.tsx`、`apps/client/app/consent/components.tsx`、`apps/client/app/line-icon.tsx`、`apps/client/app/maintenance/maintenance-screen.tsx`、`apps/client/app/nav-icon.tsx`、`apps/client/app/phrase-text.tsx`
- 見出し: `園への招待があります`、`園への招待を確認`、`招待リンクを確認できません`
- ボタン: `もう一度確認する`、`招待を受け入れる`
- ラベル: —
- aria-label: —
- リンク先: `/`、`/login`、`/register`

### `mail` — メール返信 | minori

- パス: `/ai/mail`
- 説明: メール返信の材料入力と手動編集
- モジュール: `apps/client/app/routes/mail.tsx`
- 専用部品: `apps/client/app/mail-compose/components.tsx`、`apps/client/app/mail-compose/copy.ts`、`apps/client/app/mail-compose/generated-source.tsx`、`apps/client/app/mail-compose/generation-notice.tsx`、`apps/client/app/mail-compose/navigation-guard.tsx`
- 共通部品: `apps/client/app/acceptance-recovery/guide.tsx`、`apps/client/app/acceptance-recovery/release-dialog.tsx`、`apps/client/app/account-deletion/components.tsx`、`apps/client/app/ai-keys/copy.ts`、`apps/client/app/ai-result-disclaimer.tsx`、`apps/client/app/app-shell.tsx`、`apps/client/app/app-update/update-required-gate.tsx`、`apps/client/app/back-link.tsx`、`apps/client/app/brand-mark.tsx`、`apps/client/app/check-mark.tsx`、`apps/client/app/compose-card.tsx`、`apps/client/app/compose-copy-status.tsx`、`apps/client/app/compose-field.tsx`、`apps/client/app/compose-heading.tsx`、`apps/client/app/compose-leave-guard.tsx`、`apps/client/app/compose-privacy-check.tsx`、`apps/client/app/consent/components.tsx`、`apps/client/app/consent/external-ai.tsx`、`apps/client/app/copy-label.tsx`、`apps/client/app/garden-selector.tsx`、`apps/client/app/generation-block/block-notice.tsx`、`apps/client/app/generation-block/copy.ts`、`apps/client/app/generation-block/garden-block.tsx`、`apps/client/app/generation-done-mark.tsx`、`apps/client/app/generation-progress.tsx`、`apps/client/app/jelly-arrival.tsx`、`apps/client/app/jelly-done-mark.tsx`、`apps/client/app/jelly-label.tsx`、`apps/client/app/jelly-waiting.tsx`、`apps/client/app/line-icon.tsx`、`apps/client/app/maintenance/maintenance-screen.tsx`、`apps/client/app/nav-icon.tsx`、`apps/client/app/passing-status.tsx`、`apps/client/app/phrase-text.tsx`、`apps/client/app/screen-transition.tsx`、`apps/client/app/shared-form/persistent-editor.tsx`、`apps/client/app/text-generation/copy.ts`、`apps/client/app/text-generation/request-rejection-notice.tsx`、`apps/client/app/text-generation/request-rejection.tsx`、`apps/client/app/text-result/components.tsx`
- 見出し: `確認済みの元出力`、`件名`、`件名と本文を編集`、`元のAI結果を確認しています…`、`元のAI結果を表示できません`、`元の結果は現在の園では表示しません`、`生成した返信文面`、`編集できる確定メール結果ではありません`、`編集内容を引き継ぎますか？`、`返信の材料を入力`、`返信文面の生成`、`本文`、`利用権限を確認できません`
- ボタン: `園情報を再確認する`、`件名と本文を自分で書く`、`件名をコピー`、`元の結果を再取得する`、`元出力を本文欄へ入れる`、`実行結果を再確認`、`新しい生成結果を使う`、`編集を引き継いで生成`、`本文をコピー`、`戻る`
- ラベル: `件名`、`言語 作成したい言語を選択します。`、`受信したメール 必須 相手から届いたメール本文を貼り付けます。`、`文体・トーン 相手との関係や状況に合わせます。`、`返信で伝える要点 必須 「日程OK」「資料は明日送る」など、伝えたい内容を入力します。`、`本文`
- aria-label: `この画面で保持している編集`
- リンク先: `/`、`/ai/mail`

### `seisaku` — 製作レシピ | minori

- パス: `/ai/seisaku`
- 説明: 製作レシピの材料入力と下書き編集
- モジュール: `apps/client/app/routes/seisaku.tsx`
- 専用部品: `apps/client/app/seisaku-compose/definition.ts`
- 共通部品: `apps/client/app/acceptance-recovery/guide.tsx`、`apps/client/app/acceptance-recovery/release-dialog.tsx`、`apps/client/app/account-deletion/components.tsx`、`apps/client/app/ai-keys/copy.ts`、`apps/client/app/ai-result-disclaimer.tsx`、`apps/client/app/app-shell.tsx`、`apps/client/app/app-update/update-required-gate.tsx`、`apps/client/app/back-link.tsx`、`apps/client/app/brand-mark.tsx`、`apps/client/app/check-mark.tsx`、`apps/client/app/compose-card.tsx`、`apps/client/app/compose-copy-status.tsx`、`apps/client/app/compose-field.tsx`、`apps/client/app/compose-heading.tsx`、`apps/client/app/compose-leave-guard.tsx`、`apps/client/app/compose-privacy-check.tsx`、`apps/client/app/consent/components.tsx`、`apps/client/app/consent/external-ai.tsx`、`apps/client/app/copy-label.tsx`、`apps/client/app/garden-selector.tsx`、`apps/client/app/generation-block/block-notice.tsx`、`apps/client/app/generation-block/copy.ts`、`apps/client/app/generation-block/garden-block.tsx`、`apps/client/app/generation-done-mark.tsx`、`apps/client/app/generation-progress.tsx`、`apps/client/app/jelly-arrival.tsx`、`apps/client/app/jelly-done-mark.tsx`、`apps/client/app/jelly-label.tsx`、`apps/client/app/jelly-waiting.tsx`、`apps/client/app/line-icon.tsx`、`apps/client/app/maintenance/maintenance-screen.tsx`、`apps/client/app/nav-icon.tsx`、`apps/client/app/passing-status.tsx`、`apps/client/app/phrase-text.tsx`、`apps/client/app/screen-transition.tsx`、`apps/client/app/shared-form/persistent-editor.tsx`、`apps/client/app/text-generation/compose-cards.tsx`、`apps/client/app/text-generation/compose-form.tsx`、`apps/client/app/text-generation/compose-page.tsx`、`apps/client/app/text-generation/copy.ts`、`apps/client/app/text-generation/input-rows.tsx`、`apps/client/app/text-generation/request-rejection-notice.tsx`、`apps/client/app/text-generation/request-rejection.tsx`、`apps/client/app/text-result/components.tsx`
- 見出し: `レシピを編集`、`製作の材料を入力`、`製作レシピの生成`
- ボタン: `製作レシピを再生成`、`製作レシピを生成`
- ラベル: `季節`、`素材`、`対象年齢`
- aria-label: —
- リンク先: —

### `nurie` — ぬりえ | minori

- パス: `/ai/nurie`
- 説明: ぬりえのテーマ入力と確認
- モジュール: `apps/client/app/routes/nurie.tsx`
- 専用部品: `apps/client/app/nurie-compose/definition.ts`
- 共通部品: `apps/client/app/acceptance-recovery/guide.tsx`、`apps/client/app/account-deletion/components.tsx`、`apps/client/app/ai-keys/copy.ts`、`apps/client/app/ai-result-disclaimer.tsx`、`apps/client/app/ai-results/components.tsx`、`apps/client/app/ai-results/feedback-panel.tsx`、`apps/client/app/ai-results/run-input.tsx`、`apps/client/app/app-shell.tsx`、`apps/client/app/app-update/update-required-gate.tsx`、`apps/client/app/arriving-rows.tsx`、`apps/client/app/back-link.tsx`、`apps/client/app/brand-mark.tsx`、`apps/client/app/check-mark.tsx`、`apps/client/app/compose-card.tsx`、`apps/client/app/compose-field.tsx`、`apps/client/app/compose-heading.tsx`、`apps/client/app/compose-leave-guard.tsx`、`apps/client/app/compose-privacy-check.tsx`、`apps/client/app/consent/components.tsx`、`apps/client/app/consent/external-ai.tsx`、`apps/client/app/download-mark.tsx`、`apps/client/app/garden-selector.tsx`、`apps/client/app/generation-block/block-notice.tsx`、`apps/client/app/generation-block/copy.ts`、`apps/client/app/generation-block/garden-block.tsx`、`apps/client/app/generation-done-mark.tsx`、`apps/client/app/generation-progress.tsx`、`apps/client/app/image-generation/availability-notice.tsx`、`apps/client/app/image-generation/components.tsx`、`apps/client/app/image-generation/compose-form.tsx`、`apps/client/app/image-generation/copy.ts`、`apps/client/app/image-generation/result-panel.tsx`、`apps/client/app/jelly-arrival.tsx`、`apps/client/app/jelly-done-mark.tsx`、`apps/client/app/jelly-label.tsx`、`apps/client/app/jelly-waiting.tsx`、`apps/client/app/line-icon.tsx`、`apps/client/app/maintenance/maintenance-screen.tsx`、`apps/client/app/nav-icon.tsx`、`apps/client/app/passing-status.tsx`、`apps/client/app/phrase-text.tsx`、`apps/client/app/screen-transition.tsx`、`apps/client/app/support-access/grant-form.tsx`、`apps/client/app/support-access/panel.tsx`、`apps/client/app/text-generation/input-rows.tsx`、`apps/client/app/text-result/components.tsx`
- 見出し: `ぬりえの生成`、`ぬりえの題材を入力`、`確認してから、ぬりえを1枚生成します`
- ボタン: —
- ラベル: `テーマ`、`対象年齢`
- aria-label: —
- リンク先: `/`

### `illust` — イラスト | minori

- パス: `/ai/illust`
- 説明: イラストの内容と画風の入力と確認
- モジュール: `apps/client/app/routes/illust.tsx`
- 専用部品: `apps/client/app/illust-compose/definition.ts`
- 共通部品: `apps/client/app/acceptance-recovery/guide.tsx`、`apps/client/app/account-deletion/components.tsx`、`apps/client/app/ai-keys/copy.ts`、`apps/client/app/ai-result-disclaimer.tsx`、`apps/client/app/ai-results/components.tsx`、`apps/client/app/ai-results/feedback-panel.tsx`、`apps/client/app/ai-results/run-input.tsx`、`apps/client/app/app-shell.tsx`、`apps/client/app/app-update/update-required-gate.tsx`、`apps/client/app/arriving-rows.tsx`、`apps/client/app/back-link.tsx`、`apps/client/app/brand-mark.tsx`、`apps/client/app/check-mark.tsx`、`apps/client/app/compose-card.tsx`、`apps/client/app/compose-field.tsx`、`apps/client/app/compose-heading.tsx`、`apps/client/app/compose-leave-guard.tsx`、`apps/client/app/compose-privacy-check.tsx`、`apps/client/app/consent/components.tsx`、`apps/client/app/consent/external-ai.tsx`、`apps/client/app/download-mark.tsx`、`apps/client/app/garden-selector.tsx`、`apps/client/app/generation-block/block-notice.tsx`、`apps/client/app/generation-block/copy.ts`、`apps/client/app/generation-block/garden-block.tsx`、`apps/client/app/generation-done-mark.tsx`、`apps/client/app/generation-progress.tsx`、`apps/client/app/image-generation/availability-notice.tsx`、`apps/client/app/image-generation/components.tsx`、`apps/client/app/image-generation/compose-form.tsx`、`apps/client/app/image-generation/copy.ts`、`apps/client/app/image-generation/result-panel.tsx`、`apps/client/app/jelly-arrival.tsx`、`apps/client/app/jelly-done-mark.tsx`、`apps/client/app/jelly-label.tsx`、`apps/client/app/jelly-waiting.tsx`、`apps/client/app/line-icon.tsx`、`apps/client/app/maintenance/maintenance-screen.tsx`、`apps/client/app/nav-icon.tsx`、`apps/client/app/passing-status.tsx`、`apps/client/app/phrase-text.tsx`、`apps/client/app/screen-transition.tsx`、`apps/client/app/support-access/grant-form.tsx`、`apps/client/app/support-access/panel.tsx`、`apps/client/app/text-generation/input-rows.tsx`、`apps/client/app/text-result/components.tsx`
- 見出し: `イラストの生成`、`イラストの題材を入力`、`確認してから、イラストを1枚生成します`
- ボタン: —
- ラベル: `画風`、`内容`
- aria-label: —
- リンク先: `/`

### `youroku` — 指導要録 | minori

- パス: `/ai/youroku`
- 説明: 指導要録の文案と校正を下書きとして整える
- モジュール: `apps/client/app/routes/youroku.tsx`
- 専用部品: `apps/client/app/youroku-compose/components.tsx`
- 共通部品: `apps/client/app/acceptance-recovery/guide.tsx`、`apps/client/app/acceptance-recovery/release-dialog.tsx`、`apps/client/app/account-deletion/components.tsx`、`apps/client/app/ai-keys/copy.ts`、`apps/client/app/ai-result-disclaimer.tsx`、`apps/client/app/app-shell.tsx`、`apps/client/app/app-update/update-required-gate.tsx`、`apps/client/app/back-link.tsx`、`apps/client/app/brand-mark.tsx`、`apps/client/app/check-mark.tsx`、`apps/client/app/compose-card.tsx`、`apps/client/app/compose-copy-status.tsx`、`apps/client/app/compose-field.tsx`、`apps/client/app/compose-heading.tsx`、`apps/client/app/compose-leave-guard.tsx`、`apps/client/app/compose-privacy-check.tsx`、`apps/client/app/consent/components.tsx`、`apps/client/app/consent/external-ai.tsx`、`apps/client/app/copy-label.tsx`、`apps/client/app/garden-selector.tsx`、`apps/client/app/generation-block/block-notice.tsx`、`apps/client/app/generation-block/copy.ts`、`apps/client/app/generation-block/garden-block.tsx`、`apps/client/app/generation-done-mark.tsx`、`apps/client/app/generation-progress.tsx`、`apps/client/app/jelly-arrival.tsx`、`apps/client/app/jelly-done-mark.tsx`、`apps/client/app/jelly-label.tsx`、`apps/client/app/jelly-waiting.tsx`、`apps/client/app/line-icon.tsx`、`apps/client/app/maintenance/maintenance-screen.tsx`、`apps/client/app/nav-icon.tsx`、`apps/client/app/passing-status.tsx`、`apps/client/app/phrase-text.tsx`、`apps/client/app/screen-transition.tsx`、`apps/client/app/shared-form/persistent-editor.tsx`、`apps/client/app/text-generation/compose-page.tsx`、`apps/client/app/text-generation/copy.ts`、`apps/client/app/text-generation/request-rejection-notice.tsx`、`apps/client/app/text-generation/request-rejection.tsx`、`apps/client/app/text-result/components.tsx`
- 見出し: `元AI出力`、`指導要録の材料を入力`、`指導要録の生成`、`文案と校正を編集`
- ボタン: `をコピー`、`実行結果を再確認`、`入力に戻る`
- ラベル: `学年 必須 年少以前、年少、年中、年長から選びます。`、`現在の3欄を次の生成に引き継ぐ`、`今年のエピソード 必須 見た事実だけを書きます。足りないときは、あとで不足として残します。`、`前年度記録 任意 空欄のときは、昨年との違いを作りません。`
- aria-label: `生成の状況`
- リンク先: —

### `geki` — 劇脚本メーカー | minori

- パス: `/ai/geki`
- 説明: 劇脚本の条件入力と台本の下書き編集
- モジュール: `apps/client/app/routes/geki.tsx`
- 専用部品: `apps/client/app/geki-compose/components.tsx`、`apps/client/app/geki-compose/draft-body.tsx`、`apps/client/app/geki-compose/script-editor.tsx`
- 共通部品: `apps/client/app/acceptance-recovery/guide.tsx`、`apps/client/app/acceptance-recovery/release-dialog.tsx`、`apps/client/app/account-deletion/components.tsx`、`apps/client/app/ai-keys/copy.ts`、`apps/client/app/ai-result-disclaimer.tsx`、`apps/client/app/app-shell.tsx`、`apps/client/app/app-update/update-required-gate.tsx`、`apps/client/app/back-link.tsx`、`apps/client/app/brand-mark.tsx`、`apps/client/app/check-mark.tsx`、`apps/client/app/compose-card.tsx`、`apps/client/app/compose-field.tsx`、`apps/client/app/compose-heading.tsx`、`apps/client/app/compose-leave-guard.tsx`、`apps/client/app/compose-privacy-check.tsx`、`apps/client/app/consent/components.tsx`、`apps/client/app/consent/external-ai.tsx`、`apps/client/app/copy-label.tsx`、`apps/client/app/garden-selector.tsx`、`apps/client/app/generation-block/block-notice.tsx`、`apps/client/app/generation-block/copy.ts`、`apps/client/app/generation-block/garden-block.tsx`、`apps/client/app/generation-done-mark.tsx`、`apps/client/app/generation-progress.tsx`、`apps/client/app/jelly-arrival.tsx`、`apps/client/app/jelly-done-mark.tsx`、`apps/client/app/jelly-label.tsx`、`apps/client/app/jelly-waiting.tsx`、`apps/client/app/line-icon.tsx`、`apps/client/app/maintenance/maintenance-screen.tsx`、`apps/client/app/nav-icon.tsx`、`apps/client/app/phrase-text.tsx`、`apps/client/app/screen-transition.tsx`、`apps/client/app/shared-form/persistent-editor.tsx`、`apps/client/app/text-generation/compose-cards.tsx`、`apps/client/app/text-generation/compose-page.tsx`、`apps/client/app/text-generation/copy.ts`、`apps/client/app/text-generation/request-rejection-notice.tsx`、`apps/client/app/text-generation/request-rejection.tsx`、`apps/client/app/text-generation/structured-form.tsx`、`apps/client/app/text-result/components.tsx`
- 見出し: —
- ボタン: `このセリフを消す`、`この場面を消す`、`この役を外す`、`セリフを足す`、`場面を足す`、`役を足す`
- ラベル: `セリフ`、`ナレーション`、`学年 必須`、`子どもの人数 必須 1〜40人。配役の合計をこの人数に合わせます。`、`人数`、`台本の長さ 必須`、`台本を編集`、`配役の希望 任意`、`物語のテーマ 必須 作品名を書いても、原作のセリフや歌詞は写さず独自の展開にします。`、`補足 任意`、`役の説明`、`役名`
- aria-label: —
- リンク先: —

### `kotoba` — モンテ流言葉変換 | minori

- パス: `/ai/kotoba`
- 説明: 子どもへの声かけの言い換えと下書き編集
- モジュール: `apps/client/app/routes/kotoba.tsx`
- 専用部品: `apps/client/app/kotoba-compose/definition.ts`
- 共通部品: `apps/client/app/acceptance-recovery/guide.tsx`、`apps/client/app/acceptance-recovery/release-dialog.tsx`、`apps/client/app/account-deletion/components.tsx`、`apps/client/app/ai-keys/copy.ts`、`apps/client/app/ai-result-disclaimer.tsx`、`apps/client/app/app-shell.tsx`、`apps/client/app/app-update/update-required-gate.tsx`、`apps/client/app/back-link.tsx`、`apps/client/app/brand-mark.tsx`、`apps/client/app/check-mark.tsx`、`apps/client/app/compose-card.tsx`、`apps/client/app/compose-copy-status.tsx`、`apps/client/app/compose-field.tsx`、`apps/client/app/compose-heading.tsx`、`apps/client/app/compose-leave-guard.tsx`、`apps/client/app/compose-privacy-check.tsx`、`apps/client/app/consent/components.tsx`、`apps/client/app/consent/external-ai.tsx`、`apps/client/app/copy-label.tsx`、`apps/client/app/garden-selector.tsx`、`apps/client/app/generation-block/block-notice.tsx`、`apps/client/app/generation-block/copy.ts`、`apps/client/app/generation-block/garden-block.tsx`、`apps/client/app/generation-done-mark.tsx`、`apps/client/app/generation-progress.tsx`、`apps/client/app/jelly-arrival.tsx`、`apps/client/app/jelly-done-mark.tsx`、`apps/client/app/jelly-label.tsx`、`apps/client/app/jelly-waiting.tsx`、`apps/client/app/line-icon.tsx`、`apps/client/app/maintenance/maintenance-screen.tsx`、`apps/client/app/nav-icon.tsx`、`apps/client/app/passing-status.tsx`、`apps/client/app/phrase-text.tsx`、`apps/client/app/screen-transition.tsx`、`apps/client/app/shared-form/persistent-editor.tsx`、`apps/client/app/text-generation/compose-cards.tsx`、`apps/client/app/text-generation/compose-form.tsx`、`apps/client/app/text-generation/compose-page.tsx`、`apps/client/app/text-generation/copy.ts`、`apps/client/app/text-generation/input-rows.tsx`、`apps/client/app/text-generation/request-rejection-notice.tsx`、`apps/client/app/text-generation/request-rejection.tsx`、`apps/client/app/text-result/components.tsx`
- 見出し: `言い方の生成`、`言い方を編集`、`言葉や状況を入力`
- ボタン: `言い方を再生成`、`言い方を生成`
- ラベル: `言いたくなった言葉や困っている状況`、`年齢`
- aria-label: —
- リンク先: —

### `otayori` — お便り | minori

- パス: `/ai/otayori`
- 説明: 保護者へのお便りの材料入力と下書き編集
- モジュール: `apps/client/app/routes/otayori.tsx`
- 専用部品: `apps/client/app/otayori-compose/definition.ts`
- 共通部品: `apps/client/app/acceptance-recovery/guide.tsx`、`apps/client/app/acceptance-recovery/release-dialog.tsx`、`apps/client/app/account-deletion/components.tsx`、`apps/client/app/ai-keys/copy.ts`、`apps/client/app/ai-result-disclaimer.tsx`、`apps/client/app/app-shell.tsx`、`apps/client/app/app-update/update-required-gate.tsx`、`apps/client/app/back-link.tsx`、`apps/client/app/brand-mark.tsx`、`apps/client/app/check-mark.tsx`、`apps/client/app/compose-card.tsx`、`apps/client/app/compose-copy-status.tsx`、`apps/client/app/compose-field.tsx`、`apps/client/app/compose-heading.tsx`、`apps/client/app/compose-leave-guard.tsx`、`apps/client/app/compose-privacy-check.tsx`、`apps/client/app/consent/components.tsx`、`apps/client/app/consent/external-ai.tsx`、`apps/client/app/copy-label.tsx`、`apps/client/app/garden-selector.tsx`、`apps/client/app/generation-block/block-notice.tsx`、`apps/client/app/generation-block/copy.ts`、`apps/client/app/generation-block/garden-block.tsx`、`apps/client/app/generation-done-mark.tsx`、`apps/client/app/generation-progress.tsx`、`apps/client/app/jelly-arrival.tsx`、`apps/client/app/jelly-done-mark.tsx`、`apps/client/app/jelly-label.tsx`、`apps/client/app/jelly-waiting.tsx`、`apps/client/app/line-icon.tsx`、`apps/client/app/maintenance/maintenance-screen.tsx`、`apps/client/app/nav-icon.tsx`、`apps/client/app/passing-status.tsx`、`apps/client/app/phrase-text.tsx`、`apps/client/app/screen-transition.tsx`、`apps/client/app/shared-form/persistent-editor.tsx`、`apps/client/app/text-generation/compose-cards.tsx`、`apps/client/app/text-generation/compose-form.tsx`、`apps/client/app/text-generation/compose-page.tsx`、`apps/client/app/text-generation/copy.ts`、`apps/client/app/text-generation/input-rows.tsx`、`apps/client/app/text-generation/request-rejection-notice.tsx`、`apps/client/app/text-generation/request-rejection.tsx`、`apps/client/app/text-result/components.tsx`
- 見出し: `お便りの材料を入力`、`お便りの生成`、`お便りを編集`
- ボタン: `お便りを再生成`、`お便りを生成`
- ラベル: `宛先`、`月や季節`、`持ち物`、`種類`、`場所`、`伝えたいこと`、`日時`
- aria-label: —
- リンク先: —

### `denwa` — 保護者電話対応 | minori

- パス: `/ai/denwa`
- 説明: 保護者への電話の内容入力と台本の下書き編集
- モジュール: `apps/client/app/routes/denwa.tsx`
- 専用部品: `apps/client/app/denwa-compose/definition.ts`
- 共通部品: `apps/client/app/acceptance-recovery/guide.tsx`、`apps/client/app/acceptance-recovery/release-dialog.tsx`、`apps/client/app/account-deletion/components.tsx`、`apps/client/app/ai-keys/copy.ts`、`apps/client/app/ai-result-disclaimer.tsx`、`apps/client/app/app-shell.tsx`、`apps/client/app/app-update/update-required-gate.tsx`、`apps/client/app/back-link.tsx`、`apps/client/app/brand-mark.tsx`、`apps/client/app/check-mark.tsx`、`apps/client/app/compose-card.tsx`、`apps/client/app/compose-copy-status.tsx`、`apps/client/app/compose-field.tsx`、`apps/client/app/compose-heading.tsx`、`apps/client/app/compose-leave-guard.tsx`、`apps/client/app/compose-privacy-check.tsx`、`apps/client/app/consent/components.tsx`、`apps/client/app/consent/external-ai.tsx`、`apps/client/app/copy-label.tsx`、`apps/client/app/garden-selector.tsx`、`apps/client/app/generation-block/block-notice.tsx`、`apps/client/app/generation-block/copy.ts`、`apps/client/app/generation-block/garden-block.tsx`、`apps/client/app/generation-done-mark.tsx`、`apps/client/app/generation-progress.tsx`、`apps/client/app/jelly-arrival.tsx`、`apps/client/app/jelly-done-mark.tsx`、`apps/client/app/jelly-label.tsx`、`apps/client/app/jelly-waiting.tsx`、`apps/client/app/line-icon.tsx`、`apps/client/app/maintenance/maintenance-screen.tsx`、`apps/client/app/nav-icon.tsx`、`apps/client/app/passing-status.tsx`、`apps/client/app/phrase-text.tsx`、`apps/client/app/screen-transition.tsx`、`apps/client/app/shared-form/persistent-editor.tsx`、`apps/client/app/text-generation/compose-cards.tsx`、`apps/client/app/text-generation/compose-form.tsx`、`apps/client/app/text-generation/compose-page.tsx`、`apps/client/app/text-generation/copy.ts`、`apps/client/app/text-generation/input-rows.tsx`、`apps/client/app/text-generation/request-rejection-notice.tsx`、`apps/client/app/text-generation/request-rejection.tsx`、`apps/client/app/text-result/components.tsx`
- 見出し: `電話の台本の生成`、`電話の台本を編集`、`電話の内容を入力`
- ボタン: `電話の台本を再生成`、`電話の台本を生成`
- ラベル: `伝える事実`、`電話の用件`、`避けたいこと`、`保護者の様子`
- aria-label: —
- リンク先: —

### `hiyari` — ヒヤリハット報告 | minori

- パス: `/ai/hiyari`
- 説明: ヒヤリハットの出来事の入力と報告の下書き編集
- モジュール: `apps/client/app/routes/hiyari.tsx`
- 専用部品: `apps/client/app/hiyari-compose/definition.ts`
- 共通部品: `apps/client/app/acceptance-recovery/guide.tsx`、`apps/client/app/acceptance-recovery/release-dialog.tsx`、`apps/client/app/account-deletion/components.tsx`、`apps/client/app/ai-keys/copy.ts`、`apps/client/app/ai-result-disclaimer.tsx`、`apps/client/app/app-shell.tsx`、`apps/client/app/app-update/update-required-gate.tsx`、`apps/client/app/back-link.tsx`、`apps/client/app/brand-mark.tsx`、`apps/client/app/check-mark.tsx`、`apps/client/app/compose-card.tsx`、`apps/client/app/compose-copy-status.tsx`、`apps/client/app/compose-field.tsx`、`apps/client/app/compose-heading.tsx`、`apps/client/app/compose-leave-guard.tsx`、`apps/client/app/compose-privacy-check.tsx`、`apps/client/app/consent/components.tsx`、`apps/client/app/consent/external-ai.tsx`、`apps/client/app/copy-label.tsx`、`apps/client/app/garden-selector.tsx`、`apps/client/app/generation-block/block-notice.tsx`、`apps/client/app/generation-block/copy.ts`、`apps/client/app/generation-block/garden-block.tsx`、`apps/client/app/generation-done-mark.tsx`、`apps/client/app/generation-progress.tsx`、`apps/client/app/jelly-arrival.tsx`、`apps/client/app/jelly-done-mark.tsx`、`apps/client/app/jelly-label.tsx`、`apps/client/app/jelly-waiting.tsx`、`apps/client/app/line-icon.tsx`、`apps/client/app/maintenance/maintenance-screen.tsx`、`apps/client/app/nav-icon.tsx`、`apps/client/app/passing-status.tsx`、`apps/client/app/phrase-text.tsx`、`apps/client/app/screen-transition.tsx`、`apps/client/app/shared-form/persistent-editor.tsx`、`apps/client/app/text-generation/compose-cards.tsx`、`apps/client/app/text-generation/compose-form.tsx`、`apps/client/app/text-generation/compose-page.tsx`、`apps/client/app/text-generation/copy.ts`、`apps/client/app/text-generation/input-rows.tsx`、`apps/client/app/text-generation/request-rejection-notice.tsx`、`apps/client/app/text-generation/request-rejection.tsx`、`apps/client/app/text-result/components.tsx`
- 見出し: `ヒヤリハットの出来事を入力`、`報告の下書きの生成`、`報告の下書きを編集`
- ボタン: `報告の下書きを再生成`、`報告の下書きを生成`
- ラベル: `けがの有無`、`その場でしたこと`、`何が起きそうだったか、そのときの状況`、`起きた場所`、`起きた日時`、`子どもの年齢と人数`
- aria-label: —
- リンク先: —

### `asobi` — 保育あそび提案 | minori

- パス: `/ai/asobi`
- 説明: 遊びの条件の入力と、遊びの案の下書き編集
- モジュール: `apps/client/app/routes/asobi.tsx`
- 専用部品: `apps/client/app/asobi-compose/definition.ts`
- 共通部品: `apps/client/app/acceptance-recovery/guide.tsx`、`apps/client/app/acceptance-recovery/release-dialog.tsx`、`apps/client/app/account-deletion/components.tsx`、`apps/client/app/ai-keys/copy.ts`、`apps/client/app/ai-result-disclaimer.tsx`、`apps/client/app/app-shell.tsx`、`apps/client/app/app-update/update-required-gate.tsx`、`apps/client/app/back-link.tsx`、`apps/client/app/brand-mark.tsx`、`apps/client/app/check-mark.tsx`、`apps/client/app/compose-card.tsx`、`apps/client/app/compose-copy-status.tsx`、`apps/client/app/compose-field.tsx`、`apps/client/app/compose-heading.tsx`、`apps/client/app/compose-leave-guard.tsx`、`apps/client/app/compose-privacy-check.tsx`、`apps/client/app/consent/components.tsx`、`apps/client/app/consent/external-ai.tsx`、`apps/client/app/copy-label.tsx`、`apps/client/app/garden-selector.tsx`、`apps/client/app/generation-block/block-notice.tsx`、`apps/client/app/generation-block/copy.ts`、`apps/client/app/generation-block/garden-block.tsx`、`apps/client/app/generation-done-mark.tsx`、`apps/client/app/generation-progress.tsx`、`apps/client/app/jelly-arrival.tsx`、`apps/client/app/jelly-done-mark.tsx`、`apps/client/app/jelly-label.tsx`、`apps/client/app/jelly-waiting.tsx`、`apps/client/app/line-icon.tsx`、`apps/client/app/maintenance/maintenance-screen.tsx`、`apps/client/app/nav-icon.tsx`、`apps/client/app/passing-status.tsx`、`apps/client/app/phrase-text.tsx`、`apps/client/app/screen-transition.tsx`、`apps/client/app/shared-form/persistent-editor.tsx`、`apps/client/app/text-generation/compose-cards.tsx`、`apps/client/app/text-generation/compose-form.tsx`、`apps/client/app/text-generation/compose-page.tsx`、`apps/client/app/text-generation/copy.ts`、`apps/client/app/text-generation/input-rows.tsx`、`apps/client/app/text-generation/request-rejection-notice.tsx`、`apps/client/app/text-generation/request-rejection.tsx`、`apps/client/app/text-result/components.tsx`
- 見出し: `遊びの案の生成`、`遊びの案を編集`、`遊びの条件を入力`
- ボタン: `遊びの案を再生成`、`遊びの案を生成`
- ラベル: `ねらいや今の様子`、`使える道具`、`場所`、`人数`、`年齢`
- aria-label: —
- リンク先: —

### `hattatsu` — 発達特性サポート | minori

- パス: `/ai/hattatsu`
- 説明: 困っている場面の入力と、関わり方の案の下書き編集
- モジュール: `apps/client/app/routes/hattatsu.tsx`
- 専用部品: `apps/client/app/hattatsu-compose/definition.ts`
- 共通部品: `apps/client/app/acceptance-recovery/guide.tsx`、`apps/client/app/acceptance-recovery/release-dialog.tsx`、`apps/client/app/account-deletion/components.tsx`、`apps/client/app/ai-keys/copy.ts`、`apps/client/app/ai-result-disclaimer.tsx`、`apps/client/app/app-shell.tsx`、`apps/client/app/app-update/update-required-gate.tsx`、`apps/client/app/back-link.tsx`、`apps/client/app/brand-mark.tsx`、`apps/client/app/check-mark.tsx`、`apps/client/app/compose-card.tsx`、`apps/client/app/compose-copy-status.tsx`、`apps/client/app/compose-field.tsx`、`apps/client/app/compose-heading.tsx`、`apps/client/app/compose-leave-guard.tsx`、`apps/client/app/compose-privacy-check.tsx`、`apps/client/app/consent/components.tsx`、`apps/client/app/consent/external-ai.tsx`、`apps/client/app/copy-label.tsx`、`apps/client/app/garden-selector.tsx`、`apps/client/app/generation-block/block-notice.tsx`、`apps/client/app/generation-block/copy.ts`、`apps/client/app/generation-block/garden-block.tsx`、`apps/client/app/generation-done-mark.tsx`、`apps/client/app/generation-progress.tsx`、`apps/client/app/jelly-arrival.tsx`、`apps/client/app/jelly-done-mark.tsx`、`apps/client/app/jelly-label.tsx`、`apps/client/app/jelly-waiting.tsx`、`apps/client/app/line-icon.tsx`、`apps/client/app/maintenance/maintenance-screen.tsx`、`apps/client/app/nav-icon.tsx`、`apps/client/app/passing-status.tsx`、`apps/client/app/phrase-text.tsx`、`apps/client/app/screen-transition.tsx`、`apps/client/app/shared-form/persistent-editor.tsx`、`apps/client/app/text-generation/compose-cards.tsx`、`apps/client/app/text-generation/compose-form.tsx`、`apps/client/app/text-generation/compose-page.tsx`、`apps/client/app/text-generation/copy.ts`、`apps/client/app/text-generation/input-rows.tsx`、`apps/client/app/text-generation/request-rejection-notice.tsx`、`apps/client/app/text-generation/request-rejection.tsx`、`apps/client/app/text-result/components.tsx`
- 見出し: `関わり方の案の生成`、`関わり方の案を編集`、`困っている場面を入力`
- ボタン: `関わり方の案を再生成`、`関わり方の案を生成`
- ラベル: `これまでに試したこと`、`ふだんの様子`、`困っている場面`、`年齢`
- aria-label: —
- リンク先: —

### `ehon` — 絵本ソムリエ | minori

- パス: `/ai/ehon`
- 説明: 絵本の条件の入力と、確かめた絵本の下書き編集
- モジュール: `apps/client/app/routes/ehon.tsx`
- 専用部品: `apps/client/app/ehon-compose/components.tsx`、`apps/client/app/ehon-compose/definition.ts`、`apps/client/app/ehon-compose/draft-body.tsx`
- 共通部品: `apps/client/app/acceptance-recovery/guide.tsx`、`apps/client/app/acceptance-recovery/release-dialog.tsx`、`apps/client/app/account-deletion/components.tsx`、`apps/client/app/ai-keys/copy.ts`、`apps/client/app/ai-result-disclaimer.tsx`、`apps/client/app/app-shell.tsx`、`apps/client/app/app-update/update-required-gate.tsx`、`apps/client/app/back-link.tsx`、`apps/client/app/brand-mark.tsx`、`apps/client/app/check-mark.tsx`、`apps/client/app/compose-card.tsx`、`apps/client/app/compose-field.tsx`、`apps/client/app/compose-heading.tsx`、`apps/client/app/compose-leave-guard.tsx`、`apps/client/app/compose-privacy-check.tsx`、`apps/client/app/consent/components.tsx`、`apps/client/app/consent/external-ai.tsx`、`apps/client/app/copy-label.tsx`、`apps/client/app/garden-selector.tsx`、`apps/client/app/generation-block/block-notice.tsx`、`apps/client/app/generation-block/copy.ts`、`apps/client/app/generation-block/garden-block.tsx`、`apps/client/app/generation-done-mark.tsx`、`apps/client/app/generation-progress.tsx`、`apps/client/app/jelly-arrival.tsx`、`apps/client/app/jelly-done-mark.tsx`、`apps/client/app/jelly-label.tsx`、`apps/client/app/jelly-waiting.tsx`、`apps/client/app/line-icon.tsx`、`apps/client/app/maintenance/maintenance-screen.tsx`、`apps/client/app/nav-icon.tsx`、`apps/client/app/phrase-text.tsx`、`apps/client/app/screen-transition.tsx`、`apps/client/app/shared-form/persistent-editor.tsx`、`apps/client/app/text-generation/compose-cards.tsx`、`apps/client/app/text-generation/compose-page.tsx`、`apps/client/app/text-generation/copy.ts`、`apps/client/app/text-generation/input-rows.tsx`、`apps/client/app/text-generation/request-rejection-notice.tsx`、`apps/client/app/text-generation/request-rejection.tsx`、`apps/client/app/text-generation/structured-form.tsx`、`apps/client/app/text-result/components.tsx`
- 見出し: `AIが生成したままの結果`、`絵本の条件を入力`、`絵本を探す`
- ボタン: `この本を外す`、`絵本をもう一度探す`、`絵本を探す`、`元に戻す`
- ラベル: `どんな絵本を探しているか`、`使う場面`、`年齢`
- aria-label: —
- リンク先: —

### `image-prep` — 画像を準備 | minori

- パス: `/image-prep`
- 説明: 画像ファイルの選択とアップロード準備
- モジュール: `apps/client/app/routes/image-prep.tsx`
- 専用部品: `apps/client/app/file-upload/components.tsx`
- 共通部品: `apps/client/app/account-deletion/components.tsx`、`apps/client/app/app-shell.tsx`、`apps/client/app/app-update/update-required-gate.tsx`、`apps/client/app/back-link.tsx`、`apps/client/app/brand-mark.tsx`、`apps/client/app/consent/components.tsx`、`apps/client/app/garden-selector.tsx`、`apps/client/app/line-icon.tsx`、`apps/client/app/maintenance/maintenance-screen.tsx`、`apps/client/app/nav-icon.tsx`、`apps/client/app/phrase-text.tsx`、`apps/client/app/screen-transition.tsx`
- 見出し: `1枚の画像を準備する`、`画像を準備する`
- ボタン: —
- ラベル: `写真・画像を選ぶ`
- aria-label: —
- リンク先: `/`

### `runs` — AI結果 | minori

- パス: `/runs`
- 説明: 本人が実行したAI Appの結果履歴
- モジュール: `apps/client/app/routes/runs.tsx`
- 専用部品: `apps/client/app/ai-results/feature-carousel.tsx`、`apps/client/app/ai-results/history-entry-actions.tsx`、`apps/client/app/ai-results/history-filters.tsx`
- 共通部品: `apps/client/app/account-deletion/components.tsx`、`apps/client/app/ai-results/components.tsx`、`apps/client/app/ai-results/feedback-panel.tsx`、`apps/client/app/ai-results/run-input.tsx`、`apps/client/app/app-shell.tsx`、`apps/client/app/app-update/update-required-gate.tsx`、`apps/client/app/arriving-rows.tsx`、`apps/client/app/back-link.tsx`、`apps/client/app/brand-mark.tsx`、`apps/client/app/check-mark.tsx`、`apps/client/app/consent/components.tsx`、`apps/client/app/download-mark.tsx`、`apps/client/app/exports/export-panel.tsx`、`apps/client/app/garden-selector.tsx`、`apps/client/app/image-generation/components.tsx`、`apps/client/app/jelly-arrival.tsx`、`apps/client/app/jelly-done-mark.tsx`、`apps/client/app/line-icon.tsx`、`apps/client/app/maintenance/maintenance-screen.tsx`、`apps/client/app/nav-icon.tsx`、`apps/client/app/passing-status.tsx`、`apps/client/app/phrase-text.tsx`、`apps/client/app/screen-transition.tsx`、`apps/client/app/skipped-rows-note.tsx`、`apps/client/app/support-access/grant-form.tsx`、`apps/client/app/support-access/panel.tsx`、`apps/client/app/text-result/components.tsx`
- 見出し: `AI結果`、`最近の実行`
- ボタン: `アーカイブした結果を表示`、`タイトルを変更`、`もう一度取得する`、`やめる`、`機能名に戻す`、`絞り込みを解除`、`最新の履歴を取得`、`通常の履歴を表示`
- ラベル: `AI App で絞り込む`、`開始日`、`終了日`、`処理状態`、`表示する履歴`、`履歴を絞り込む`
- aria-label: —
- リンク先: —

### `run` — AI結果の詳細 | minori

- パス: `/runs/:runId`
- 説明: 本人が実行したAI App結果の詳細
- モジュール: `apps/client/app/routes/run.tsx`
- 専用部品: —
- 共通部品: `apps/client/app/account-deletion/components.tsx`、`apps/client/app/ai-results/components.tsx`、`apps/client/app/ai-results/feedback-panel.tsx`、`apps/client/app/ai-results/run-input.tsx`、`apps/client/app/app-shell.tsx`、`apps/client/app/app-update/update-required-gate.tsx`、`apps/client/app/arriving-rows.tsx`、`apps/client/app/back-link.tsx`、`apps/client/app/brand-mark.tsx`、`apps/client/app/check-mark.tsx`、`apps/client/app/consent/components.tsx`、`apps/client/app/download-mark.tsx`、`apps/client/app/image-generation/components.tsx`、`apps/client/app/jelly-arrival.tsx`、`apps/client/app/jelly-done-mark.tsx`、`apps/client/app/line-icon.tsx`、`apps/client/app/maintenance/maintenance-screen.tsx`、`apps/client/app/nav-icon.tsx`、`apps/client/app/passing-status.tsx`、`apps/client/app/phrase-text.tsx`、`apps/client/app/screen-transition.tsx`、`apps/client/app/support-access/grant-form.tsx`、`apps/client/app/support-access/panel.tsx`、`apps/client/app/text-result/components.tsx`
- 見出し: —
- ボタン: `もう一度取得する`、`園情報を再取得する`
- ラベル: —
- aria-label: `対象の園`
- リンク先: —

### `shared` — 園の共有 | minori

- パス: `/shared`
- 説明: 園内で共有された成果物の一覧
- モジュール: `apps/client/app/routes/shared.tsx`
- 専用部品: —
- 共通部品: `apps/client/app/account-deletion/components.tsx`、`apps/client/app/ai-results/components.tsx`、`apps/client/app/ai-results/feedback-panel.tsx`、`apps/client/app/ai-results/run-input.tsx`、`apps/client/app/app-shell.tsx`、`apps/client/app/app-update/update-required-gate.tsx`、`apps/client/app/arriving-rows.tsx`、`apps/client/app/back-link.tsx`、`apps/client/app/brand-mark.tsx`、`apps/client/app/check-mark.tsx`、`apps/client/app/consent/components.tsx`、`apps/client/app/copy-label.tsx`、`apps/client/app/download-mark.tsx`、`apps/client/app/garden-selector.tsx`、`apps/client/app/image-generation/components.tsx`、`apps/client/app/jelly-arrival.tsx`、`apps/client/app/jelly-done-mark.tsx`、`apps/client/app/line-icon.tsx`、`apps/client/app/maintenance/maintenance-screen.tsx`、`apps/client/app/nav-icon.tsx`、`apps/client/app/passing-status.tsx`、`apps/client/app/phrase-text.tsx`、`apps/client/app/screen-transition.tsx`、`apps/client/app/shared-artifacts/components.tsx`、`apps/client/app/skipped-rows-note.tsx`、`apps/client/app/support-access/grant-form.tsx`、`apps/client/app/support-access/panel.tsx`、`apps/client/app/text-result/components.tsx`
- 見出し: `園の共有`、`共有された成果物`
- ボタン: `もう一度取得する`
- ラベル: —
- aria-label: —
- リンク先: —

### `shared-artifact` — 共有された成果物 | minori

- パス: `/shared/:shareId`
- 説明: 園内で共有された成果物の内容
- モジュール: `apps/client/app/routes/shared-artifact.tsx`
- 専用部品: —
- 共通部品: `apps/client/app/account-deletion/components.tsx`、`apps/client/app/ai-results/components.tsx`、`apps/client/app/ai-results/feedback-panel.tsx`、`apps/client/app/ai-results/run-input.tsx`、`apps/client/app/app-shell.tsx`、`apps/client/app/app-update/update-required-gate.tsx`、`apps/client/app/arriving-rows.tsx`、`apps/client/app/back-link.tsx`、`apps/client/app/brand-mark.tsx`、`apps/client/app/check-mark.tsx`、`apps/client/app/consent/components.tsx`、`apps/client/app/copy-label.tsx`、`apps/client/app/download-mark.tsx`、`apps/client/app/image-generation/components.tsx`、`apps/client/app/jelly-arrival.tsx`、`apps/client/app/jelly-done-mark.tsx`、`apps/client/app/line-icon.tsx`、`apps/client/app/maintenance/maintenance-screen.tsx`、`apps/client/app/nav-icon.tsx`、`apps/client/app/passing-status.tsx`、`apps/client/app/phrase-text.tsx`、`apps/client/app/screen-transition.tsx`、`apps/client/app/shared-artifacts/components.tsx`、`apps/client/app/skipped-rows-note.tsx`、`apps/client/app/support-access/grant-form.tsx`、`apps/client/app/support-access/panel.tsx`、`apps/client/app/text-result/components.tsx`
- 見出し: —
- ボタン: `もう一度取得する`、`園情報を再取得する`
- ラベル: —
- aria-label: `対象の園`
- リンク先: —

### `verify-email` — メールアドレスの確認 | minori

- パス: `/verify-email`
- 説明: minoriの登録メールアドレスを確認します
- モジュール: `apps/client/app/routes/verify-email.tsx`
- 専用部品: —
- 共通部品: `apps/client/app/brand-mark.tsx`、`apps/client/app/jelly-arrival.tsx`、`apps/client/app/phrase-text.tsx`
- 見出し: `メールアドレスを確認`、`確認が完了しました`
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: `/`

### `legal` — 利用規約とプライバシーポリシー | minori

- パス: `/legal/:document`
- 説明: minoriの利用規約とプライバシーポリシー
- モジュール: `apps/client/app/routes/legal.tsx`
- 専用部品: —
- 共通部品: `apps/client/app/brand-mark.tsx`、`apps/client/app/phrase-text.tsx`
- 見出し: `文書が見つかりません`
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: `/`

### `support` — サポート | minori

- パス: `/support`
- 説明: minoriへのお問い合わせ先と、返答の目安、アカウントの削除の案内
- モジュール: `apps/client/app/routes/support.tsx`
- 専用部品: —
- 共通部品: `apps/client/app/brand-mark.tsx`、`apps/client/app/phrase-text.tsx`
- 見出し: `アカウントの削除`、`お問い合わせ先`、`サポート`、`メールに書いてほしいこと`、`規約とポリシー`
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: `/`、`/login`、`/settings`

### `not-found` — ページが見つかりません | minori

- パス: `/*`
- 説明: —
- モジュール: `apps/client/app/routes/not-found.tsx`
- 専用部品: —
- 共通部品: `apps/client/app/brand-mark.tsx`、`apps/client/app/phrase-text.tsx`、`apps/client/app/route-fallback.tsx`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `shared-form` — 共通フォーム | minori

- パス: `/ai/shared-form`
- 公開範囲: 開発ビルドのみ（本番ビルドでは未登録で、ページが見つからない画面になる）
- 説明: フォーム型AIの共通画面。実行と送信はしません。
- モジュール: `apps/client/app/routes/shared-form.tsx`
- 専用部品: `apps/client/app/shared-form/components.tsx`、`apps/client/app/shared-form/version-panel.tsx`
- 共通部品: `apps/client/app/back-link.tsx`、`apps/client/app/check-mark.tsx`、`apps/client/app/copy-label.tsx`、`apps/client/app/jelly-done-mark.tsx`、`apps/client/app/jelly-label.tsx`、`apps/client/app/passing-status.tsx`、`apps/client/app/phrase-text.tsx`、`apps/client/app/screen-transition.tsx`
- 見出し: `フォームの共通画面`、`共有した内容`、`個人情報の確認`、`編集と版`
- ボタン: `この版に戻す`、`コピー`、`確認して続ける`、`確認へ進む`、`共有する`、`再生成`、`新しく作成`、`途中結果は表示しない`、`入力に戻る`、`版として保存`
- ラベル: `いまの下書き`、`園の全員`、`画面確認用の合成結果`、`共有する範囲`、`入力`
- aria-label: —
- リンク先: `/`

## 共通部品

### `apps/client/app/acceptance-recovery/guide.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`illust`、`kotoba`、`mail`、`nurie`、`otayori`、`seisaku`、`youroku`
- 見出し: —
- ボタン: `受付状況を確認`、`受付不明を解除`、`状態を再確認`
- ラベル: —
- aria-label: —
- リンク先: `/runs`

### `apps/client/app/acceptance-recovery/release-dialog.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`kotoba`、`mail`、`otayori`、`seisaku`、`youroku`
- 見出し: `受付不明を解除しますか？`
- ボタン: `解除する`、`解除せず戻る`
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/account-deletion/components.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`garden-application`、`geki`、`hattatsu`、`hiyari`、`home`、`illust`、`image-prep`、`invitation`、`kotoba`、`login`、`mail`、`members`、`nurie`、`otayori`、`run`、`runs`、`seisaku`、`settings`、`shared`、`shared-artifact`、`usage`、`youroku`
- 見出し: `アカウントの削除`、`アカウントの削除の手続き中です`
- ボタン: `アカウントを削除する`、`やめる`
- ラベル: `日後に、園へ共有したものを含めて完全に消えることを理解しました`
- aria-label: —
- リンク先: `/`

### `apps/client/app/ai-keys/copy.ts`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`illust`、`kotoba`、`mail`、`nurie`、`ops`、`otayori`、`seisaku`、`settings`、`youroku`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/ai-keys/status-label.tsx`

- 使う画面: `ops`、`settings`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/ai-result-disclaimer.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`illust`、`kotoba`、`mail`、`nurie`、`otayori`、`seisaku`、`youroku`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/ai-results/components.tsx`

- 使う画面: `illust`、`nurie`、`run`、`runs`、`shared`、`shared-artifact`
- 見出し: `結果本文`、`入力内容`
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: `/`、`/runs`

### `apps/client/app/ai-results/feedback-panel.tsx`

- 使う画面: `illust`、`nurie`、`run`、`runs`、`shared`、`shared-artifact`
- 見出し: `この結果の評価`、`改善のために本文を提供しますか（任意）`
- ボタン: —
- ラベル: —
- aria-label: `提供する本文`、`評価`
- リンク先: —

### `apps/client/app/ai-results/run-input.tsx`

- 使う画面: `illust`、`nurie`、`ops`、`run`、`runs`、`shared`、`shared-artifact`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/app-shell.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`garden-application`、`geki`、`hattatsu`、`hiyari`、`home`、`illust`、`image-prep`、`invitation`、`kotoba`、`login`、`mail`、`members`、`nurie`、`otayori`、`run`、`runs`、`seisaku`、`settings`、`shared`、`shared-artifact`、`usage`、`youroku`
- 見出し: `ログイン状態を確認しています`、`ログイン状態を確認できません`、`端末の下書きを確認できません`、`毎日のことばを、安心して育てる。`
- ボタン: `もう一度確認する`
- ラベル: —
- aria-label: `minori ホーム`、`メインナビゲーション`、`モバイルナビゲーション`、`設定を開く`
- リンク先: `/`、`/login`、`/register`、`/settings`

### `apps/client/app/app-update/update-required-gate.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`garden-application`、`geki`、`hattatsu`、`hiyari`、`home`、`illust`、`image-prep`、`invitation`、`kotoba`、`login`、`mail`、`members`、`nurie`、`otayori`、`register`、`run`、`runs`、`seisaku`、`settings`、`shared`、`shared-artifact`、`usage`、`youroku`
- 見出し: `新しい版があります`
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/arriving-rows.tsx`

- 使う画面: `illust`、`nurie`、`run`、`runs`、`shared`、`shared-artifact`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/back-link.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`illust`、`image-prep`、`kotoba`、`mail`、`nurie`、`otayori`、`run`、`runs`、`seisaku`、`shared`、`shared-artifact`、`shared-form`、`usage`、`youroku`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/brand-mark.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`garden-application`、`geki`、`hattatsu`、`hiyari`、`home`、`illust`、`image-prep`、`invitation`、`kotoba`、`legal`、`login`、`mail`、`members`、`not-found`、`nurie`、`ops`、`otayori`、`register`、`run`、`runs`、`seisaku`、`settings`、`shared`、`shared-artifact`、`support`、`usage`、`verify-email`、`youroku`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: `minori`
- リンク先: `/`

### `apps/client/app/check-mark.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`illust`、`kotoba`、`mail`、`members`、`nurie`、`ops`、`otayori`、`register`、`run`、`runs`、`seisaku`、`shared`、`shared-artifact`、`shared-form`、`youroku`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/compose-card.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`illust`、`kotoba`、`mail`、`nurie`、`otayori`、`seisaku`、`youroku`
- 見出し: —
- ボタン: `確認へ進む`、`入力に戻る`
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/compose-copy-status.tsx`

- 使う画面: `asobi`、`denwa`、`hattatsu`、`hiyari`、`kotoba`、`mail`、`otayori`、`seisaku`、`youroku`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/compose-field.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`illust`、`kotoba`、`mail`、`nurie`、`otayori`、`seisaku`、`youroku`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/compose-heading.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`illust`、`kotoba`、`mail`、`nurie`、`otayori`、`seisaku`、`youroku`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/compose-leave-guard.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`illust`、`kotoba`、`mail`、`nurie`、`otayori`、`seisaku`、`youroku`
- 見出し: `入力内容を破棄しますか？`
- ボタン: `編集を続ける`
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/compose-privacy-check.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`illust`、`kotoba`、`mail`、`nurie`、`otayori`、`seisaku`、`youroku`
- 見出し: `個人情報の確認`
- ボタン: `確認して続ける`、`入力に戻る`
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/consent/components.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`garden-application`、`geki`、`hattatsu`、`hiyari`、`home`、`illust`、`image-prep`、`invitation`、`kotoba`、`login`、`mail`、`members`、`nurie`、`otayori`、`register`、`run`、`runs`、`seisaku`、`settings`、`shared`、`shared-artifact`、`usage`、`youroku`
- 見出し: `利用規約とプライバシー`、`利用規約とプライバシーポリシーへの同意`
- ボタン: `やめる`、`撤回してログアウト`
- ラベル: —
- aria-label: —
- リンク先: `/`

### `apps/client/app/consent/external-ai.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`illust`、`kotoba`、`mail`、`nurie`、`otayori`、`seisaku`、`settings`、`youroku`
- 見出し: `外部のAI事業者へ送る許可`
- ボタン: `もう一度確認する`、`やめる`、`許可を取り消す`
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/copy-label.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`kotoba`、`mail`、`ops`、`otayori`、`seisaku`、`shared`、`shared-artifact`、`shared-form`、`youroku`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/download-mark.tsx`

- 使う画面: `illust`、`members`、`nurie`、`run`、`runs`、`shared`、`shared-artifact`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/exports/export-panel.tsx`

- 使う画面: `members`、`runs`
- 見出し: —
- ボタン: —
- ラベル: `ファイルの形式`
- aria-label: —
- リンク先: —

### `apps/client/app/garden-applications/components.tsx`

- 使う画面: `garden-application`、`home`
- 見出し: `これまでの申請`
- ボタン: `もう一度取得する`
- ラベル: `あなたの役職`、`園名`、`都道府県`、`連絡先のメールアドレス`
- aria-label: —
- リンク先: `/`、`/garden-application`

### `apps/client/app/garden-selector.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`home`、`illust`、`image-prep`、`kotoba`、`mail`、`members`、`nurie`、`otayori`、`runs`、`seisaku`、`shared`、`usage`、`youroku`
- 見出し: `所属する園`
- ボタン: `もう一度確認する`
- ラベル: `利用する園を選択`
- aria-label: `所属する園`
- リンク先: —

### `apps/client/app/generation-block/block-notice.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`illust`、`kotoba`、`mail`、`nurie`、`otayori`、`seisaku`、`youroku`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/generation-block/copy.ts`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`illust`、`kotoba`、`mail`、`nurie`、`otayori`、`seisaku`、`youroku`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/generation-block/garden-block.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`illust`、`kotoba`、`mail`、`nurie`、`otayori`、`seisaku`、`youroku`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/generation-done-mark.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`illust`、`kotoba`、`mail`、`nurie`、`otayori`、`seisaku`、`youroku`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/generation-progress.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`illust`、`kotoba`、`mail`、`nurie`、`otayori`、`seisaku`、`youroku`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/image-generation/availability-notice.tsx`

- 使う画面: `illust`、`nurie`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/image-generation/components.tsx`

- 使う画面: `illust`、`nurie`、`run`、`runs`、`shared`、`shared-artifact`
- 見出し: —
- ボタン: `画像を再読込`
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/image-generation/compose-form.tsx`

- 使う画面: `illust`、`nurie`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/image-generation/copy.ts`

- 使う画面: `illust`、`nurie`
- 見出し: `入力内容を確認しました`、`保存したイラスト`、`保存したぬりえ`
- ボタン: `イラストを生成`、`イラストを生成（AIの設定が必要）`、`イラストを生成（一時停止中）`、`イラストを生成（許可が必要）`、`イラストを生成（許可が未確認）`、`イラストを生成（今月は停止中）`、`イラストを生成（準備中）`、`イラストを生成（停止中）`、`イラストを生成（同意が必要）`、`ぬりえを生成`、`ぬりえを生成（AIの設定が必要）`、`ぬりえを生成（一時停止中）`、`ぬりえを生成（許可が必要）`、`ぬりえを生成（許可が未確認）`、`ぬりえを生成（今月は停止中）`、`ぬりえを生成（準備中）`、`ぬりえを生成（停止中）`、`ぬりえを生成（同意が必要）`、`実行状態の確認が必要です`、`状態の再確認が必要です`、`生成しています…`、`生成できるか確認中…`、`生成結果を確認中…`、`別のイラストを生成`、`別のぬりえを生成`、`利用状態を再確認`
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/image-generation/result-panel.tsx`

- 使う画面: `illust`、`nurie`
- 見出し: —
- ボタン: `状態を再確認`
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/jelly-arrival.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`illust`、`kotoba`、`mail`、`nurie`、`otayori`、`run`、`runs`、`seisaku`、`shared`、`shared-artifact`、`verify-email`、`youroku`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/jelly-done-mark.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`illust`、`kotoba`、`mail`、`members`、`nurie`、`ops`、`otayori`、`run`、`runs`、`seisaku`、`shared`、`shared-artifact`、`shared-form`、`youroku`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/jelly-label.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`illust`、`kotoba`、`mail`、`nurie`、`otayori`、`seisaku`、`shared-form`、`youroku`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/jelly-waiting.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`illust`、`kotoba`、`mail`、`nurie`、`otayori`、`seisaku`、`youroku`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/line-icon.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`garden-application`、`geki`、`hattatsu`、`hiyari`、`home`、`illust`、`image-prep`、`invitation`、`kotoba`、`login`、`mail`、`members`、`nurie`、`otayori`、`run`、`runs`、`seisaku`、`settings`、`shared`、`shared-artifact`、`usage`、`youroku`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/maintenance/maintenance-screen.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`garden-application`、`geki`、`hattatsu`、`hiyari`、`home`、`illust`、`image-prep`、`invitation`、`kotoba`、`login`、`mail`、`members`、`nurie`、`otayori`、`register`、`run`、`runs`、`seisaku`、`settings`、`shared`、`shared-artifact`、`usage`、`youroku`
- 見出し: `ただいまメンテナンス中です`
- ボタン: `もう一度確認する`
- ラベル: —
- aria-label: —
- リンク先: `/`、`/support`

### `apps/client/app/nav-icon.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`garden-application`、`geki`、`hattatsu`、`hiyari`、`home`、`illust`、`image-prep`、`invitation`、`kotoba`、`login`、`mail`、`members`、`nurie`、`otayori`、`run`、`runs`、`seisaku`、`settings`、`shared`、`shared-artifact`、`usage`、`youroku`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/passing-status.tsx`

- 使う画面: `asobi`、`denwa`、`hattatsu`、`hiyari`、`illust`、`kotoba`、`mail`、`members`、`nurie`、`ops`、`otayori`、`run`、`runs`、`seisaku`、`settings`、`shared`、`shared-artifact`、`shared-form`、`youroku`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/phrase-text.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`garden-application`、`geki`、`hattatsu`、`hiyari`、`home`、`illust`、`image-prep`、`invitation`、`kotoba`、`legal`、`login`、`mail`、`members`、`not-found`、`nurie`、`ops`、`otayori`、`register`、`run`、`runs`、`seisaku`、`settings`、`shared`、`shared-artifact`、`shared-form`、`support`、`usage`、`verify-email`、`youroku`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/route-fallback.tsx`

- 使う画面: `not-found`、`ops`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: `/`

### `apps/client/app/screen-transition.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`home`、`illust`、`image-prep`、`kotoba`、`mail`、`nurie`、`otayori`、`run`、`runs`、`seisaku`、`settings`、`shared`、`shared-artifact`、`shared-form`、`usage`、`youroku`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/shared-artifacts/components.tsx`

- 使う画面: `shared`、`shared-artifact`
- 見出し: `共有された内容`、`共有の解除`
- ボタン: `やめる`、`をコピー`、`共有を解除`
- ラベル: —
- aria-label: `コピー`
- リンク先: `/shared`

### `apps/client/app/shared-form/persistent-editor.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`kotoba`、`mail`、`otayori`、`seisaku`、`youroku`
- 見出し: `下書き`
- ボタン: `この版に戻す`、`この編集で上書き`、`コピー`、`をコピー`、`共有を解除`、`破棄`、`版を保存`、`保存内容を再読込`
- ラベル: —
- aria-label: `下書きの編集と保存`、`共有snapshot`、`再読込前の未保存の編集`
- リンク先: —

### `apps/client/app/skipped-rows-note.tsx`

- 使う画面: `home`、`ops`、`runs`、`shared`、`shared-artifact`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/support-access/grant-form.tsx`

- 使う画面: `illust`、`nurie`、`run`、`runs`、`settings`、`shared`、`shared-artifact`
- 見出し: —
- ボタン: `やめる`
- ラベル: `見られる期間`、`相談の内容`、`担当者コード`
- aria-label: —
- リンク先: —

### `apps/client/app/support-access/panel.tsx`

- 使う画面: `illust`、`nurie`、`run`、`runs`、`settings`、`shared`、`shared-artifact`
- 見出し: `サポートに見せている内容`、`サポートの閲覧許可`
- ボタン: `許可の状態をもう一度取得する`、`許可を取り消す`
- ラベル: —
- aria-label: `いま出している許可`
- リンク先: `/support`

### `apps/client/app/support/support-note.tsx`

- 使う画面: `login`、`register`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: `/support`

### `apps/client/app/text-generation/compose-cards.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`kotoba`、`otayori`、`seisaku`
- 見出し: `生成結果`、`入力を確認しました`
- ボタン: `実行状況を再確認`
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/text-generation/compose-form.tsx`

- 使う画面: `asobi`、`denwa`、`hattatsu`、`hiyari`、`kotoba`、`otayori`、`seisaku`
- 見出し: —
- ボタン: `をコピー`
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/text-generation/compose-page.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`kotoba`、`otayori`、`seisaku`、`youroku`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: `/`

### `apps/client/app/text-generation/copy.ts`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`kotoba`、`mail`、`otayori`、`seisaku`、`youroku`
- 見出し: `この園では一時停止中です`、`この機能はまだ公開されていません`、`園のAIの設定が必要です`、`園の利用額が、止める額に達しています`
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/text-generation/input-rows.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`hattatsu`、`hiyari`、`illust`、`kotoba`、`nurie`、`otayori`、`seisaku`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/text-generation/request-rejection-notice.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`kotoba`、`mail`、`otayori`、`seisaku`、`youroku`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/text-generation/request-rejection.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`kotoba`、`mail`、`otayori`、`seisaku`、`youroku`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/text-generation/structured-form.tsx`

- 使う画面: `ehon`、`geki`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/text-result/components.tsx`

- 使う画面: `asobi`、`denwa`、`ehon`、`geki`、`hattatsu`、`hiyari`、`illust`、`kotoba`、`mail`、`nurie`、`ops`、`otayori`、`run`、`runs`、`seisaku`、`shared`、`shared-artifact`、`youroku`
- 見出し: —
- ボタン: —
- ラベル: —
- aria-label: —
- リンク先: —

### `apps/client/app/two-factor/components.tsx`

- 使う画面: `login`、`settings`
- 見出し: `2段階認証`
- ボタン: `メールアドレスの入力に戻る`、`もう一度取得する`、`やめる`
- ラベル: `回復コード（例: abcde-12345）`、`現在のパスワード`、`認証アプリの6桁のコード`
- aria-label: `回復コード`、`設定キー`
- リンク先: —
