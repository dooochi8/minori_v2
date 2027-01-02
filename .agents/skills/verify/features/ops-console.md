---
feature: ops-console
screens: ops
---

# 運営画面

運営者表（D1 の `platform_operators`）に入っている本人だけが `/ops` で、園・API キーの状態・ユーザーと所属・当月の推定原価・エラー分類・監査ログを本文なしで見る。運営者以外（未ログイン・一般・owner・admin）には画面も API も「ページが見つかりません」（404）になる。園の新設申請の承認・却下（`garden-application.md`）、園ごとの AI App の停止・再開、一時追加枠の付与・取消のほかは読み取り専用で、情報を返すたびに `operator_audit_logs` へ `ops.overview.view` が1行残り、次に開いたときの監査ログに出る。

## Sub-features

- `ops-not-found` 運営者以外の `/ops` は見出し「ページが見つかりません」。`GET /api/v1/ops/overview` は404 `NOT_FOUND`。
- `ops-organizations` 区域「園」の表（新しい順）。園名と ID、状態、有効なメンバー数、当月の推定原価と処理中の分、止めている AI App と理由。
- `ops-ai-keys` 区域「園」の各行の「APIキー」。Claude と Gemini に「未登録」「使えます」「要確認」のどれか1つ。キーの値・末尾の文字・登録した人と、操作は出さない。直近に失敗があっても、使えるキーは「使えます」。
- `ops-feature-suspensions` 区域「園」の各行の「AI App」と「理由（監査ログに残ります）」と、ボタン「この園で止める」／「使えるように戻す」。止めた App はその園の職員のホームで「一時停止中」になり、入力画面へのリンクが消える。作成画面を URL で開いても生成ボタンは「（一時停止中）」で押せない。監査ログに `ops.organization_feature.suspend`／`resume`。
- `ops-quota-grants` 区域「園」の各行の「一時追加枠の AI App」「職員1人あたり月に足す回数（1〜1000）」「最後の日（この日の終わりまで）」「付ける理由（監査ログに残ります）」と、ボタン「一時追加枠を付ける」。有効な枠は「職員1人あたり月にN回追加（M月D日まで）」と理由・「取り消す」（読み上げ名は「〈App〉の一時追加枠（M月D日まで）を取り消す」）で出る。「取り消す」は確認の区域「一時追加枠の取り消しの確認」を開き、「取り消す理由（監査ログに残ります）」とボタン「取り消しを確定する」「やめる」を出す。その園の職員の利用状況（`/usage`）の利用枠が増える。監査ログに `ops.organization_quota_grant.create`／`revoke` と理由、対象の欄に「一時追加枠 N回・M月D日まで（枠 〈ID〉）」。
- `ops-support-access` 区域「サポート閲覧」。「あなたの担当者コード」とボタン「担当者コードをコピー」、許可の表（園・許可した人、相談の内容、期限、見られるもの）。ボタン「開く」（読み上げ名は「〈園〉：AI結果 〈ID〉 を開く」など）で内容の区域を開き、「閉じる」で閉じる。許可がなければ「いま見られるものはありません。」。期限切れ・取消・削除の後は「開けませんでした。…」を出して一覧を取り直す。「許可の一覧を取り直す」でこの区域だけ取り直せる。監査ログに `ops.support_access_grant.list`／`view`。
- `ops-users` 区域「ユーザーと所属」の表（登録の新しい順）。メールアドレスと ID、アカウントの状態、メール確認、所属（園・役割・状態）。名前は出さない。
- `ops-errors` 見出し「エラー分類（YYYY年M月）」の表。AI App・結果（失敗・拒否・空の出力）・分類コード・件数。
- `ops-client-errors` 見出し「画面の予期しないエラー（YYYY年M月）」の表。画面・起きた所（画面の表示／画面の処理／裏で動く処理）・種類（`TypeError` など）・件数。記録がなければ「今月はまだ記録がありません。」。メール確認済みのログイン中の利用者の画面で起きた例外が `POST /api/v1/client-errors` に種類と画面名だけで送られる。
- `ops-audit` 区域「監査ログ」の表。園の監査と運営の閲覧を新しい順に100件。運営の停止・再開と一時追加枠の行は「理由」の欄に理由を出し、一時追加枠の行は対象の欄に枠の ID・回数・期限も出す。結果の欄は JSON で記録された行も `status` だけを出す。ボタン「最新の情報を取得」。
- `ops-skipped` 形が想定と違う記録は、その行だけ外して「形が想定と違う記録がN件あり、表示していません。」と出す。 画面が知らない値の行は、区域・園の欄ごとに「この画面では表示できない〈園・ユーザーなど〉がN件あります。」と出す。

## How to get to it (user POV)

- URL `/ops` を直接開く。ナビやホームからのリンクは置かない。
- 運営者の登録は D1 で `INSERT INTO platform_operators (user_id, created_at_ms) VALUES ('<user id>', <epoch ms>)`（手順は `docs/ops-console.md`）。

## Driving it with verify-app

Preconditions:

- `launch` 済み。シナリオが owner と運営者を `seed` し、運営者は `await grantOperator(利用者)` で運営者表に入れる。

- **到達と拒否。** `node scripts/verify-app.mjs run ops-overview`。未ログインと owner では「ページが見つかりません」と API の404、運営者では4つの表、「最新の情報を取得」で前回の閲覧の `ops.overview.view` が監査ログに1行増えることを残す。
- **園の API キーの状態。** `node scripts/verify-app.mjs run ops-ai-keys`（`launch --synthetic` が要る。専用の園を2つ作る）。どちらも「未登録」から、園長が設定で Claude を登録すると「使えます」、支払いの理由で断られても「使えます」のまま（表の上に説明の文）、キーを断られると「要確認」になり、隣の園は「未登録」のまま。キーの値・末尾・登録した人・操作が欄にないことと、幅1280で園の状態「有効」が、幅1024で園名が、それぞれ1行に収まることも見る。
- **AI App の停止・再開。** `node scripts/verify-app.mjs run ops-feature-suspensions`。理由なしは入力を求め、「メール返信」を止めると園の行と監査ログに残り、owner のホームでは「一時停止中」、`/ai/mail` の生成ボタン「返信文面を生成（一時停止中）」は押せない。「使えるように戻す」でホームのリンクが戻る。
- **一時追加枠。** `node scripts/verify-app.mjs run ops-quota-grants`（`launch --synthetic` が要る）。owner がメール返信を1回生成して利用枠を記録し、運営者が空のまま押すと入力を求め、月20回を付けると園の行と監査ログ（理由・回数・期限つき）に出て、owner の `/usage` の利用枠が20増える。「取り消す」は確認を挟み、理由が空なら入力を求め、確定すると元に戻る。

- **サポート閲覧。** `node scripts/verify-app.mjs run ops-support-access`（`launch --synthetic` が要る）。owner がぬりえと園の共有を1件ずつ作り、`run`・`shared-artifact` の区域「サポートの閲覧許可」と `settings` の区域「サポートに見せている内容」から許可し、運営者が画像・園の共有・園の設定を開く。範囲外の ID の404、監査ログの行、取消の後の404（本文・画像）、`expireSupportGrants(運営者)` で期限切れにした許可が断られることを残す。
- **画面の予期しないエラー。** `node scripts/verify-app.mjs run ops-client-errors`。運営者の画面で、文面に個人情報を入れた例外を `window` の error と未処理の Promise の失敗として起こし、送られた本文が種類と画面名だけで文面を含まないこと、同じ組み合わせを2回起こしても1回しか送らないこと、「最新の情報を取得」で表の件数が1ずつ増えることを残す（件数は運営の API で前後を比べる）。描画の例外（root のエラー境界）は `tests/route-fallback.test.mjs` で確かめる。

## Gotchas

- 運営画面は PC 前提。幅 320 でも表は横にスクロールするが、検証は幅 1280 を正とする。
- 運営者表から外す・アカウント停止・ログイン期限切れの拒否は `apps/api/tests/ops-overview.test.mjs` で確かめる。
- 止めた App の受付拒否（403 `AI_FEATURE_SUSPENDED`）、受付済み Run の配信から完了と精算まで、止めた後の再生成の拒否、ほかの園・App への影響なし、運営者以外の404は `apps/api/tests/ops-feature-suspensions.test.mjs` で確かめる（drive の環境では AI App が生成できないことがあるため）。
- 一時追加枠の期限切れ（日本時間の最後の日の終わり）、取消後の判定、同時の受付で上限を超えないこと、ほかの園・App・職員への影響、照合で上限超えにしないこと、入力の拒否、運営者以外の404（書き込みの直前に運営者でなくなった場合を含む）、停止中の園への付与の拒否、月をまたぐ枠の各月への加算は `apps/api/tests/ops-quota-grants.test.mjs` で確かめる（drive では時刻を進められないため）。
- 画面のエラーの記録に文面・個人情報が入らないこと、送信元・ログインの確認、DB の CHECK の総当たり、730日の保持は `apps/api/tests/client-errors.test.mjs` と `tests/client-errors.test.mjs` で確かめる。
- サポート閲覧の、許可できる人の組み合わせ、期限切れ・取消・撤回・退園・停止・降格・削除・共有の解除・運営者から外れた直後の拒否は `apps/api/tests/support-access.test.mjs` と `support-access-view.test.mjs` で確かめる（時計を差し替える）。
- 本文・ファイル名・Token が応答に出ないことは T-LOG-01（`apps/api/tests/no-body-observation.test.mjs` の `ops-response`）で確かめる。
