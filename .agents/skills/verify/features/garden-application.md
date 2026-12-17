---
feature: garden-application
screens: home, garden-application, ops
---

# 園の新設申請

招待のないメール確認済みの利用者が、園名・都道府県・役職・連絡先メールで園の新設を申請し（`/garden-application`）、運営者が運営画面（`/ops`）の「園の新設申請」で承認・却下する（REQ-ORG-01、HIRANO-638）。承認すると園ができ、申請者が園の管理者になる。運営者が自分の申請を承認・却下することはできない。一般の申請はサーバー設定 `ORGANIZATION_APPLICATIONS=open` のときだけ受け付け、既定は閉じている（verify-app の `launch` は開く）。

## Sub-features

- `garden-application-entry` 所属する園がないホームに、リンク「自分の園を作るには、園の新設を申請できます」。受付中か、過去の申請があるときだけ出る。
- `garden-application-form` 見出し「園の新設申請」。園名・都道府県（47から選ぶ）・あなたの役職・連絡先のメールアドレス、ボタン「申請する」。住所・電話・証明書は求めない。
- `garden-application-history` 区域「これまでの申請」。状態（審査中・承認済み・却下）、却下の理由。審査中の間はフォームを出さない（1人1件）。
- `garden-application-closed` 受付を止めている設定では「現在は招待制のため、園の新設申請を受け付けていません。」。
- `ops-applications` 運営画面の区域「園の新設申請」。審査中を古い順に先に、決定済みは新しい順。ボタン「承認して園を作る」は確認の「承認を確定する」を押して初めて決まる。「却下する」は理由が必須で、理由は申請者にそのまま（改行も）表示する。一覧を開くたびに `ops.organization_application.list` が監査に残る。

## How to get to it (user POV)

- 園に所属していない状態でホームを開き、リンクから進む。URL `/garden-application` を直接開いてもよい。
- 運営者は `/ops` を開く（運営者の登録は `docs/ops-console.md`）。

## Driving it with verify-app

Preconditions:

- `launch` 済み（`ORGANIZATION_APPLICATIONS=open`）。シナリオが運営者と申請者を `seed` し、運営者は `await grantOperator(利用者)` で運営者表に入れる。

- **申請から承認まで。** `node scripts/verify-app.mjs run garden-application`。ホームの導線、入力、「審査中」、運営画面での承認と確認、申請者のホームに園が出るまでを残す。

## Gotchas

- 却下・重複申請・未確認ユーザー・受付停止・運営者以外の拒否・二重承認・自分の申請の承認は `apps/api/tests/organization-applications.test.mjs` で確かめる。
- 承認・却下の通知メールはない。申請者はこの画面で結果を見る。
