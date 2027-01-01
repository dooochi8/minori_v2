---
feature: settings-usage
screens: settings, usage
---

# 設定と利用状況

設定では、プロフィールの確認、表示テーマ（ライト・ダーク・端末に合わせる）の切り替え、ログアウトを行う。owner と admin は設定から「園の利用状況」へ進み、当月のクレジットと原価を見る。表示中の園の owner は「会話の保持期間」で保持期間の変更を予約し、発効前に取り消す。「AIのAPIキー」では、owner が園の Claude と Gemini のキーを登録・確かめ直し・差し替え・削除し、admin は状態だけを見る。

## Sub-features

- `settings-profile` 見出し「プロフィール」。
- `settings-theme` 見出し「表示テーマ」の選択。再読込後も保たれる。
- `settings-signout` 見出し「ログアウト」。
- `settings-usage-link` owner・admin にだけ見出し「園の利用状況」を表示する。
- `settings-retention` 表示中の園の owner にだけ見出し「会話の保持期間」を表示する。現在の日数、ラベル「新しい保持期間」の選択、ボタン「影響を確認する」で件数と発効日（予約から7日後）、ボタン「この内容で変更を予約」で予約。予約中は「N日への変更を予約中です。」とボタン「予約を取り消す」。
- `settings-ai-keys` 表示中の園の owner・admin にだけ見出し「AIのAPIキー」を表示する。Claude と Gemini の行ごとに札「未登録」「使えます」「要確認」、登録した日時と人、最後に確かめた日時、最後の失敗。owner には「〇〇のキーを登録する」「確かめ直す」「差し替える」「削除する」。登録の欄はキーを伏せ字で受け、保存した後も再表示しない。登録・差し替え・削除はminoriのパスワードを確かめる。Gemini は「請求先を設定した有料のキーです」のチェックが要る。拒否や失敗の後は、入れ直す欄へフォーカスを戻す。取り直しに失敗しても、前に取得した内容と入力中の欄を残し、「もう一度取得する」を出す。`/settings#ai-keys` で開くと見出しへフォーカスする。iPhone・iPad のアプリの中では、登録・差し替えの操作と事業者へのリンクを出さず、「このアプリでは、キーの登録と差し替えはできません。」と案内する（D-27-15）。
- `settings-support-access` 見出し「サポートに見せている内容」。出した許可の一覧（対象への行き先、期限、相談の内容、「許可を取り消す」）。owner・admin には「園の設定をサポートに見せる」と、園の共有と設定についてほかの管理者が出した許可も出る。シナリオは `ops-support-access`（[ops-console](ops-console.md)）。
- `settings-account-deletion` 見出し「アカウントの削除」。ボタン「アカウントを削除する」→ チェック「30日後に、園へ共有したものを含めて完全に消えることを理解しました」→「削除を依頼してログアウト」で全端末からログアウトし、ログイン画面に取り消せる期限を出す。ほかに園長（管理者）がいない園がある人は断られる。削除の手続き中にログインし直すと、見出し「アカウントの削除の手続き中です」と「削除を取り消す」だけの画面になる。
- `usage-cost-lines` `/usage` の見出し「今月の利用額と、止める額」。園の今月の利用額（見積もり、処理中を含む）と、知らせる額・止める額を出す。達していれば「知らせる額に達しました。」か「止める額で作れないAppがあります。」、止める額が画像1枚の見積もりより低ければ「いまの額の設定では、画像を作れません。」。変える欄には、画像1枚を約何円で数えるかも出す。owner だけにボタン「額を変える」が出て、「知らせる額（円）」「止める額（円）」を変えられる（1〜10,000円、知らせる額は止める額以下。止める額はなくせない）。admin には額だけを見せる。`/usage#cost-lines` で開くと見出しへフォーカスする。
- `usage-view` `/usage` の見出し「利用状況」「利用者クレジット」「原価」。記録がなければ「この園では今月まだ AI App が使われていません」と、ホームへ進むリンク「AI App を選ぶ」。ボタン「最新の記録を取得」。取り直している間と失敗したときは前の記録を残し、失敗は「最新の記録を取得できませんでした。前に取得した記録を表示しています。」と伝える。各カードの対象は「あなた」「園共通」、ほかの職員は園の管理と同じ名前（同名は「名前（1）」、名前を取れない人は「ほかの職員 1」。番号は今月の利用者の中で利用者ごとに決まり、行の並びでは変わらない。画面の決まった言葉と紛らわしい名前にも番号を添える）で、内部の利用者IDは出さない。職員の一覧を取得できなかったときは、その旨と「最新の記録を取得」での再読み込みを注記する。各カードの右上に、利用枠（原価は上限）に対する残りの割合を輪で描き、横に「残り N%」（残りの額から整数で切り捨て、わずかなら「1%未満」）を出す。輪の図は読み上げに出さない。表示する割合が20%以下なら見出しを「残りわずか」（0%のときは「残り」のまま）にし、弧を注意の色にする（合成 Provider では20%以下にならないので、この分岐は tests/usage-ring.test.mjs で確かめる）。「視差効果を減らす」では輪を動かさない。

## How to get to it (user POV)

- ナビ「設定」、または上部バーの `aria-label="設定を開く"`。
- 設定の「園の利用状況」から利用状況へ進む。
- 設定の「会話の保持期間」は、ホームの園の選択で owner の園を選んでいるときだけ出る。

## Driving it with verify-app

Preconditions:

- `seed-user --verified --garden 検証ひまわり園 --role owner` 済み。

- **設定へ移動。** `node scripts/verify-app.mjs run home-signed-in`。ナビ「設定」で見出し「設定」まで進む。
- **利用状況の到達。** `node scripts/verify-app.mjs run screens-smoke`。`usage` のタイトルとスクリーンショットを残す。
- **保持期間の予約と取消。** `node scripts/verify-app.mjs run retention-change`（`launch --synthetic` のrun）。owner が「新しい保持期間」で30日を選び「影響を確認する」→「この内容で変更を予約」で「30日への変更を予約中です。」、現在の保持期間は365日のまま。member の設定には変更欄がなく、member の `PATCH /retention-policy` は403 `RETENTION_OWNER_REQUIRED`。owner が「予約を取り消す」で「予約していた変更を取り消しました。保持期間は変わりません。」。
- **園の API キー。** `node scripts/verify-app.mjs run ai-key-settings`（`launch --synthetic` のrun。専用の園を作る）。拒否・確かめられない・登録・有料の確認欄・要確認・差し替え・支払いの失敗の知らせ（ホームと設定）・削除を順に通し、admin には状態だけが出ることを見る。最後に、入力したキーが登録の要求の本文に出たこと（見張りが効いている証拠）と、入力したキーとパスワードが URL・ほかの要求・コンソール・読み直した応答・localStorage・sessionStorage・IndexedDB・画面のどこにも残っていないことを確かめる。
- **アプリの中の園の API キー。** `node scripts/verify-app.mjs run ai-key-settings-in-app`（`launch --synthetic` のrun。専用の園を作る）。`apps/ios` が固定した版の Capacitor の `native-bridge.js` を、`scripts/verify-app-ios-bridge.mjs` でページの最初に入れてアプリの中を再現する。WKWebView そのものではない。同じ幅のブラウザでは登録の欄が出ること、アプリでは登録・差し替え・入力欄・事業者へのリンクが無く、確かめ直しと削除はできることを見る。
- **園の月の止める額。** `node scripts/verify-app.mjs run cost-lines`（`launch --synthetic` のrun。専用の園を作る）。合成 Provider の額は1円に満たないので、`setMonthlyAiCost(園, 円)` で今月の利用額を置く。知らせる額でホームに告知が出ること、ぬりえの画面を開いている間に止める額へ達すると実際の受付が429 `ORGANIZATION_COST_STOPPED` で断り、入力を残して案内を出すこと、止まっていてもメール返信は作れること、止める額を0円にできないこと、額を上げるとまた作れること、職員には利用額への入口を出さないことを見る。同時の受付・日本時間の月の境界・権限は `apps/api/tests/cost-lines.test.mjs` と `cost-lines-property.test.mjs` で確かめる。
- **記録がない月。** `node scripts/verify-app.mjs run usage-empty`。シナリオが新しい園の owner を作り、設定から利用状況へ進んで空の状態と「AI App を選ぶ」からホームへの移動を残す。
- **記録がある月。** `node scripts/verify-app.mjs run usage-recorded`（`launch --synthetic` のrun）。`seed-user --verified --garden <園名> --role owner` の owner で mail を1回生成してから利用状況を開く。suite では suite の owner を使う（登録の送信元上限 15分20件に当たらないよう、新しい利用者を作らない）。AI App の名前はホームと同じ「メール返信」、内部の単位名は出ず、原価は円の整数（1円未満は「1 円未満」、端数は「約」）。各カードに残りの輪と「残り N%」があり、弧は下地と違う色で強制カラーでも見分けられ、reduced-motion で読み込み直すと輪が動かず、ダークでは弧の色が替わる。ライトとダークの画面を残す。
- **ほかの職員の名前。** `node scripts/verify-app.mjs run usage-staff-names`（`launch --synthetic` のrun）。シナリオが新しい園の owner と member を作り、member が mail を1回生成してから owner が利用状況を開く。member の行は名前「検証 利用職員」で出て、内部の利用者IDと「ユーザーID」は出ない。
- **規約の版が上がった後。** `node scripts/verify-app.mjs run usage-consent-required`。シナリオが園の owner を作って利用状況を開き、`changeAfterAnswers(expireTermsConsent, owner)` で規約・ポリシーの同意を取り下げた状態（Session は残す）にしてから「最新の記録を取得」を押す。API は 403 `CONSENT_REQUIRED` で、画面は「この園の利用状況を表示する権限がありません」ではなく同意の画面になる。同意すると同じ利用状況を読み直す。
- **アカウントの削除と取消。** `node scripts/verify-app.mjs run account-deletion`。シナリオが同じ園の owner と member を作る。ただ一人の owner は削除を断られ、member は「削除を依頼してログアウト」でセッションが消え `/api/v1/features` が401、ログインし直すと取消画面（通常の API は401のまま）。`/settings` に出た同じ画面の「この端末からログアウト」は「ログアウトしました。」を出し（HIRANO-918）、もう一度ログインして「削除を取り消す」でホームへ戻る。30日後の完全削除は実時間で待てないので API の試験（`apps/api/tests/account-deletion.test.mjs`）で確かめる。
- **テーマの絵と空の案内（Jelly）。** `node scripts/verify-app.mjs run jelly-moments`。シナリオが記録のない園の owner を作り、「表示テーマ」で「ダーク」「ライト」を選んだときだけ絵が動いて元に戻ること、幅 1280・390・320px で枠に収まること、ナビ「AI結果」で開いた空の案内の箱が一度動いて止まること、reduced-motion ではどちらも動かないことを確かめる。
- **テーマの保存。** シナリオは未作成。「表示テーマ」で選んだあと再読込し、選択が保たれることを `step` で残す。

## Gotchas

- 利用状況は owner・admin のみ。member で開くと権限不足の表示になる。
- 7日後の発効は実時間では待てない。発効の境界（1ms前は予約中、ちょうどで適用）と既存データへの適用は API の試験（`apps/api/tests/retention-policy.test.mjs`）で確かめる。
- テーマは `localStorage` の `minori:theme` に保存される。新しいブラウザコンテキストでは初期値（端末に合わせる）に戻る。
