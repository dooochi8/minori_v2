---
feature: ops-console
screens: ops
---

# 運営画面

運営者表（D1 の `platform_operators`）に入っている本人だけが `/ops` で、園・ユーザーと所属・当月の推定原価・エラー分類・監査ログを本文なしで見る。運営者以外（未ログイン・一般・owner・admin）には画面も API も「ページが見つかりません」（404）になる。園の新設申請の承認・却下（`garden-application.md`）と、園ごとの AI App の停止・再開のほかは読み取り専用で、情報を返すたびに `operator_audit_logs` へ `ops.overview.view` が1行残り、次に開いたときの監査ログに出る。

## Sub-features

- `ops-not-found` 運営者以外の `/ops` は見出し「ページが見つかりません」。`GET /api/v1/ops/overview` は404 `NOT_FOUND`。
- `ops-organizations` 区域「園」の表（新しい順）。園名と ID、状態、有効なメンバー数、当月の推定原価と処理中の分、止めている AI App と理由。
- `ops-feature-suspensions` 区域「園」の各行の「AI App」と「理由（監査ログに残ります）」と、ボタン「この園で止める」／「使えるように戻す」。止めた App はその園の職員のホームで「一時停止中」になり、入力画面へのリンクが消える。作成画面を URL で開いても生成ボタンは「（一時停止中）」で押せない。監査ログに `ops.organization_feature.suspend`／`resume`。
- `ops-users` 区域「ユーザーと所属」の表（登録の新しい順）。メールアドレスと ID、アカウントの状態、メール確認、所属（園・役割・状態）。名前は出さない。
- `ops-errors` 見出し「エラー分類（YYYY年M月）」の表。AI App・結果（失敗・拒否・空の出力）・分類コード・件数。
- `ops-audit` 区域「監査ログ」の表。園の監査と運営の閲覧を新しい順に100件。結果の欄は JSON で記録された行も `status` だけを出す。ボタン「最新の情報を取得」。
- `ops-skipped` 形が想定と違う記録は、その行だけ外して「形が想定と違う記録がN件あり、表示していません。」と出す。

## How to get to it (user POV)

- URL `/ops` を直接開く。ナビやホームからのリンクは置かない。
- 運営者の登録は D1 で `INSERT INTO platform_operators (user_id, created_at_ms) VALUES ('<user id>', <epoch ms>)`（手順は `docs/ops-console.md`）。

## Driving it with verify-app

Preconditions:

- `launch` 済み。シナリオが owner と運営者を `seed` し、運営者は `grantOperator(利用者)` で運営者表に入れる。

- **到達と拒否。** `node scripts/verify-app.mjs run ops-overview`。未ログインと owner では「ページが見つかりません」と API の404、運営者では4つの表、「最新の情報を取得」で前回の閲覧の `ops.overview.view` が監査ログに1行増えることを残す。
- **AI App の停止・再開。** `node scripts/verify-app.mjs run ops-feature-suspensions`。理由なしは入力を求め、「メール返信」を止めると園の行と監査ログに残り、owner のホームでは「一時停止中」、`/ai/mail` の生成ボタン「返信文面を生成（一時停止中）」は押せない。「使えるように戻す」でホームのリンクが戻る。

## Gotchas

- 運営画面は PC 前提。幅 320 でも表は横にスクロールするが、検証は幅 1280 を正とする。
- 運営者表から外す・アカウント停止・ログイン期限切れの拒否は `apps/api/tests/ops-overview.test.mjs` で確かめる。
- 止めた App の受付拒否（403 `AI_FEATURE_SUSPENDED`）、受付済み Run の配信から完了と精算まで、止めた後の再生成の拒否、ほかの園・App への影響なし、運営者以外の404は `apps/api/tests/ops-feature-suspensions.test.mjs` で確かめる（drive の環境では AI App が生成できないことがあるため）。
- 本文・ファイル名・Token が応答に出ないことは T-LOG-01（`apps/api/tests/no-body-observation.test.mjs` の `ops-response`）で確かめる。
