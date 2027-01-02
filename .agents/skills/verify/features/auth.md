---
feature: auth
screens: login, register, verify-email, legal
---

# 認証（登録・メール確認・ログイン・規約同意）

利用者はメールアドレスとパスワードでアカウントを作り、利用規約とプライバシーポリシーに同意し、メール確認のあとログインする。ログインフォームから認証済みになると（2段階認証・同意・端末の後片付けの再試行のあとを含む）、「ログイン中」の表示を挟まず、履歴を置き換えて `/` へ自動で移る。同意を撤回するとログアウトし、再び同意するまで同意画面より先へ進めない。未確認のアカウントはログインできず、Session Cookie も発行されない。ログイン済みのブラウザで `/login` を開くと、「この端末からログアウト」と「すべての端末からログアウト」の操作が出る。ログイン済みのブラウザで `/register` を開くと、登録フォームの代わりにログイン中の案内が出る。

## Sub-features

- `auth-register` 登録フォームでアカウントを作り（メール確認待ち）、受付を `role=status` で示す。
- `auth-register-signed-in` ログイン済みで `/register` を開くと、登録フォームを出さず、小見出し「ログイン中」・見出し「（お名前）さん」・メールアドレスとリンク「ホームへ進む」、ログアウトはリンク「ログイン画面」で行う案内を出す。ログイン状態の確認中は `role=status` に「ログイン状態を確認しています…」。同意待ちのSessionでは小見出し「同意待ち」・見出し「ログインしています」と、ホームで同意すると使える旨を出す（単体試験 `tests/register-signed-in.test.mjs` で確認）。
- `auth-register-invalid` 不正なメール形式を `role=alert` で拒否し、受付を出さない。
- `auth-login-unverified` 未確認アカウントのログインを403で拒否し、Cookie を発行しない。
- `auth-login` 確認済みアカウントでログインすると、`/` へ自動で移り見出し「おかえりなさい。（お名前）」を出す。ログイン済みで `/login` を直接開くと「ログイン中」とお名前、主ボタンのリンク「ホームへ進む」、ログアウトの操作を出す。
- `auth-sign-in-limit` 同じ送信元からのログイン・2段階認証の設定と解除・6桁コードの確認は、10秒あけずに続けて3回まで。4回目は照合せずに429で止め、`role=alert` で「10秒ほど待ってから、もう一度お試しください。」と案内する。パスワードやコードの誤りとは言わず、入力も画面もそのまま残り、待って押し直すと進める。
- `auth-signout` 「この端末からログアウト」「すべての端末からログアウト」でログイン状態を終える。
- `auth-verify-email` 確認リンクの `/verify-email` で確認を完了する。
- `auth-consent-register` 登録フォームの同意チェック（既定は未選択）がないと登録できない。同意した文書の種類・版・日時を記録する。
- `auth-consent-withdraw` `/settings` のカード「利用規約とプライバシー」で同意を撤回すると、全端末からログアウトする。
- `auth-consent-again` 同意のない利用者がログインすると同意画面を出し、同意するまで `/api/v1` を403（`CONSENT_REQUIRED`）で止める。文書の版が上がったときも同じ。
- `auth-two-factor` `/settings` のカード「2段階認証」で、現在のパスワードを入れて設定キーと回復コード10個を出し、認証アプリの6桁のコードで有効にする。有効な人はログインのときパスワードのあとに6桁コード（または回復コード）を求められ、コードを確かめるまで Session Cookie は出ない。無効にするとほかの端末はログアウトする。
- `auth-theme` ログイン前の画面にも保存したテーマ（なければ system）を当て、ログインの前後で配色を変えない。
- `auth-invitation-session-check` 招待画面は、ログイン状態を確認できない・同意待ちのとき未ログイン向けの案内を出さず、確認失敗の表示か同意画面を出す。未ログインのときだけログイン・登録へ案内する。
- `maintenance-screen` 復旧作業で API を止めているあいだ（`docs/recovery.md`「止める・戻す」）、ホーム・`/login`・`/register` を開くとメンテナンスの画面を出し、「もう一度確認する」で戻ったかを確かめ直せる。
- `session-entry-actions` 未ログインの招待画面とホームで、リンク「ログイン」と「アカウントを作成」を同じ高さで並べる。
- `ios-update-required` API に iOS の版の下限（`IOS_MIN_APP_RELEASE`）があるとき、下限より古い版の見出し（`x-minori-ios-version`・`x-minori-ios-build`）で開いた `/login`・`/register`・`/` は、get-session 403（`APP_UPDATE_REQUIRED`）を受けて見出し「新しい版があります」と TestFlight での更新の案内だけを出し、ナビ・リンク・ボタン・入力を出さない。ログイン済みでも同じ。版なし（Web）と下限以上の版は止めない。
- `entry-brand-panel` ログイン前の入口（`/login`・`/register`・未ログインのホーム・`/verify-email`・招待・規約・404）のロゴは「minori」の文字でなくマークの画像（リンク名は minori のまま）。`/login`・`/register` の説明側は日だまりの面で、面の文字はライト・ダークとも 4.5:1 以上。動きを減らす設定の起動演出と、演出が消えたあとのホームは同じマークと同じ背景色。
- `login-friends` `/login` の説明側に、5つの実のキャラ（洋なし・どんぐり・柿・豆・いちご）と吹き出しの挨拶を出す。読み上げには出さない飾りで、メール欄ではフォームの方を見て、パスワード欄では目を閉じ、送信中は待ち、ログインフォームで断られると首をかしげ（2段階認証のコードの間は見守ったまま）、サインインが通るとホームへ移るまでの間だけ跳ねる。断られた表情は、入力に戻ると終わる。ログイン済みの画面では、現在のパスワードの欄で目を閉じ、ログアウトの処理中は待ち、失敗で首をかしげる。動きを減らす設定では表情と言葉だけが替わる。
- `auth-signed-out-quiet` 未ログインで画面を開いても、ログイン状態の確認（`GET /api/auth/get-session`）は 200 `signed_out` を返し、コンソールエラーと 400 以上の応答を出さない。

## How to get to it (user POV)

- 未ログインで `/` を開き、リンク「ログイン」または「アカウントを作成」を選ぶ。
- `/login` のリンク「新規登録」、`/register` のリンク「ログイン」で行き来する。
- 確認メールのリンクから `/verify-email` を開く（ローカルでは `launch --synthetic` の受信箱から得る）。
- 登録画面と同意画面のリンクから `/legal/terms`、`/legal/privacy` を開く（施行日・版と本文。同意欄のリンクは別タブで開く）。
- `/settings` のカード「利用規約とプライバシー」で同意の記録を見て、撤回する。

## Driving it with verify-app

Preconditions:

- `node scripts/verify-app.mjs doctor` がすべて OK。
- 確認済みの利用者が必要な操作は、先に `node scripts/verify-app.mjs seed-user --verified` を実行する。

- **登録と未確認拒否。** `node scripts/verify-app.mjs run auth-register-unverified`。`register › ボタン「アカウントを作成」`で登録API 202、`role=status` に「登録を受け付けました」。続く `login › ボタン「ログイン」`で403、`role=alert` が出て、名前に `session` を含む Cookie が0件。
- **ログイン済みの登録画面。** `seed-user --verified` のあと `node scripts/verify-app.mjs run auth-register-signed-in`。`/register` に小見出し「ログイン中」と見出し「（お名前）さん」・メールアドレスが出て、見出し「アカウントを作成」とボタン「アカウントを作成」は0件。リンク「ホームへ進む」で `/` の「おかえりなさい。」を開く。
- **確認済みログイン。** `seed-user --verified` のあと `node scripts/verify-app.mjs run home-signed-in`。ログインAPI 200、`/` へ自動で移り `#home-title` が出る。
- **メール確認。** `node scripts/verify-app.mjs launch --synthetic` のあと `node scripts/verify-app.mjs run auth-verify-email`。`register › ボタン「アカウントを作成」`で202。受信箱の確認リンクで `verify-email › ボタン「メールアドレスを確認する」`を押すと200、`role=status` に「確認が完了しました」が出てチェックの絵が一度動いて止まり、Session Cookie は0件。同じTokenの再利用は4xx。続く `login › ボタン「ログイン」`で200。
- **規約同意と撤回。** `node scripts/verify-app.mjs launch --synthetic` のあと `node scripts/verify-app.mjs run auth-consent`。チェック「利用規約とプライバシーポリシーに同意します」は未選択で始まり、同意して登録すると202。`/settings` のカードに2件の「…に同意」が出る。「同意を撤回」→「撤回してログアウト」で撤回API 200、`role=status` に「同意を撤回したため、ログアウトしました。」、Session Cookie は0件。再ログインで見出し「利用規約とプライバシーポリシーへの同意」が出て `/api/v1/features` は403。`/` を開いても同じ画面で、そこの「この端末からログアウト」は「ログアウトしました。」を出す（HIRANO-918）。もう一度ログインして「同意して続ける」のあと200に戻る。
- **規約とポリシーの本文。** `node scripts/verify-app.mjs run legal-ai-contract`。利用者は要らない。幅 320・390・1280px で `/legal/terms` と `/legal/privacy` を開き、第10条「利用枠と料金」・第11条「園が契約する AI 事業者と API キー」と、第4・7・8項に、契約するのは園、料金は園に請求、キーの保存と削除の文があり、横にはみ出さないことを確かめる。
- **2段階認証。** `node scripts/verify-app.mjs run auth-two-factor`。利用者は自分で seed する。カード「2段階認証」は「無効」で始まり、パスワードを入れて「2段階認証を設定する」で設定キー（base32）と回復コード10個とリンク「この端末の認証アプリで開く」（otpauth）が出る。違うコードは `role=alert`、正しいコードで `role=status` に「2段階認証を有効にしました」。ログアウトして `login` すると見出し「2段階認証」が出て Session Cookie は0件。正しいコードか回復コードで `/` へ自動で移る。最後に無効にする。
- **ログインの回数制限。** `node scripts/verify-app.mjs run auth-sign-in-limit`。利用者は自分で seed する。違うパスワードは401で「…パスワード、または確認状態を確認してください。」、3回続けたあとに正しいパスワードを送ると429で「短い間にログインが続いたため、まだ確認していません。10秒ほど待ってから、もう一度お試しください。」になり、パスワードの入力は残る。`retry-after` の秒数だけ待って押し直すと200で `/` へ移る。`/settings` で2段階認証を設定するときの現在のパスワードも、4回目は同じ案内で止まり、入力は残る。有効にしたあとの6桁コードも同じで、見出し「2段階認証」の画面のまま待って進める。
- **ログイン前のテーマ。** `seed-user --verified` のあと `node scripts/verify-app.mjs run theme-signed-out`。OS ダーク・テーマ system で `/login`・`/register`・`/verify-email`・`/legal/terms` の `--app-bg` が `#251F1C`、ログイン後のホームも同じ。`/settings` で「ライト」を選ぶとその場と OS ダークの `/register` が `#FFF3E6`、OS ライトで「ダーク」を選ぶと `/legal/privacy` が `#251F1C`。
- **入口のマークと日だまりの面。** `node scripts/verify-app.mjs run entry-brand-panel`。利用者は要らない。ライト・ダークと幅 320・1280 で `/login`・`/register` を開き、リンク「minori」の画像が `/brand/minori-mark.webp` で読み込めていること、`.registration-intro` に背景色があり `::before` の飾りがないこと、面の文字のコントラストの最小値が 4.5 以上を確かめる。未ログインのホーム・`/verify-email`・招待・`/legal/terms`・404 でも同じマーク。最後に動きを減らす設定で起動演出を出し、演出の背景色とマークが、閉じたあとのホームと同じことを確かめる。
- **ログイン画面のキャラ。** `node scripts/verify-app.mjs run login-friends`。利用者は自分で seed する。ライト・ダークと幅 1280・768・667（横向き）・481・390・320 で `/login` を開き、5体が登場して面の中に収まり、吹き出しがロゴと見出しに重ならないこと、メール欄の上端が幅ごとの上限（シナリオの `maxEmailTop`）より下がらないこと、メール欄で顔がフォームの方（PC は右、スマホは下）へ寄ること、パスワード欄で開いた目が0件になること、吹き出しの文字が 4.5:1 以上なことを確かめる。違うパスワードは401で `role=alert` と「あれれ？」、正しいパスワードは `get-session` の応答を止めた間だけ「やったね」で、応答を戻すとホームへ移る。サインインのあとの `get-session` が 503 でも登場の動きをやり直さない。`reducedMotion: reduce` では登場・瞬き・漂い・挨拶の交代の `animation-name` がすべて `none`。
- **招待画面のログイン状態。** `node scripts/verify-app.mjs run auth-invitation-session-check`。利用者は要らない。`get-session` を 503 にして `/invitation/<ID>#token=…` を開くと見出し「ログイン状態を確認できません」、403 `CONSENT_REQUIRED` では見出し「利用規約とプライバシーポリシーへの同意」で、どちらも見出し「園への招待があります」は 0 件で、URL に Token は残らない。応答を戻すと 200 `signed_out` で見出し「園への招待があります」とリンク「ログイン」が出て、URL に Token は残らない。
- **メンテナンスの画面。** `node scripts/verify-app.mjs run maintenance-screen`。確認済みの利用者でログインしてホームを出したあと、`page.route` で `/api/health` 以外の `/api/**` を 503（本文 `code: MAINTENANCE`、ヘッダー `minori-maintenance: closed`・`retry-after: 300`）に差し替える。幅 320px と 1280px で再読み込みすると見出し「ただいまメンテナンス中です」、ボタン「もう一度確認する」、リンク「サポートを開く」が出る。止めたまま押しても同じ画面で、差し替えを外して押すとログインしたまま「おかえりなさい。」に戻る。止めた状態で `/login` と `/register`（登録フォームは出ない）を開いても同じ画面。Worker が実際に全 API を止めることは `apps/api/tests/maintenance-mode.test.mjs` が確かめ、ここでは画面の出し方だけを見る（ローカルの Worker の Secret を run の途中で切り替えられないため）。
- **ログイン前の入口ボタンの高さ。** `node scripts/verify-app.mjs run session-entry-actions`。利用者は要らない。未ログインで `/invitation/<ID>`（Token なし、「招待リンクを確認できません」）と `/` を幅 390・320・1280px で開き、リンク「ログイン」と「アカウントを作成」の高さが同じで、同じ行に並ぶときは上端も揃う。
- **未ログインの静かさ。** `node scripts/verify-app.mjs run auth-signed-out-quiet`。利用者は自分で seed する。未ログインで `/login`・`/register`・`/verify-email`・`/legal/terms`・`/`・`/ai/mail`・`/settings` を開き、各画面の `get-session`（`/verify-email` と `/legal/terms` は呼ばない）が 200 `{"status":"signed_out"}`、ログイン後は 200 `authenticated`。ログアウト後のホームまで通して、コンソールエラーと 400 以上の応答が 0 件。
- **Session の復元と期限切れ。** `node scripts/verify-app.mjs run auth-session-lifecycle`。利用者は自分で seed する。`/settings` の再読み込みと新しいタブでログインしたまま。シナリオの `changeAfterAnswers(expireSessions, user)` が、残っている読み込みの応答を待ってから D1 の `session` の作成と最終利用を API の期限より前へずらして再読み込みすると、画面が受ける `get-session` は 401（API は `SESSION_EXPIRED`）で Session Cookie を消し、保護された画面はログインの案内だけを出す。`/settings` の同意の読み込みを止めたままログアウトし、読み込みの 401 がログアウトの応答より先に届いても「ログアウトしました。」を出す（HIRANO-864）。ログアウトの前の Cookie を戻すと `signed_out`（サーバー側の Session も消えている）。でたらめな値の Cookie でも `signed_out`。
- **古い版の iOS アプリ。** `node scripts/verify-app.mjs run ios-update-required`。利用者は自分で seed する。drive の API は下限 `1.2 (30)` で起動する（`scenarios/support/ios-release.mjs`）。版なしの `/login` は get-session 200 でフォームが出る。`page.setExtraHTTPHeaders` で `1.2 (29)` の見出しを付けると `/login`・`/register` が get-session 403 で見出し「新しい版があります」、`role=alert` に「この版のままでは使えません。TestFlight で minori を更新してください。」、`main` のリンク・ボタン・入力とナビが 0 件。`1.2 (30)` で開いたフォームの送信の前に `1.2 (29)` へ替えると、`POST /api/auth/sign-in/email` が 403 で同じ案内に替わる。`1.2 (30)` でログインすると `/` へ移り、ログインしたまま `1.2 (29)` で `/` を開くと同じ案内、`1.2 (30)` に戻すとホームに戻る。iOS アプリの WKWebView と Native HTTP Bridge は通らない（見出しは Playwright が付ける）。
- **不正なメール。** シナリオは未作成。`/register` で `getByLabel("メールアドレス")` に `invalid-email` を入れて送信すると、`role=alert` が「メールアドレスの形式を確認してください。」になり、`role=status` は0件。

## Gotchas

- ログインに成功すると `/login` から `/` へ自動で移る（履歴は置き換え）。ログイン後すぐ別の画面を開く手順は、`signedInHome()` でホームの表示を待ってから `page.goto` する（遷移と重ならないように）。
- 未確認ログインの403はブラウザのコンソールに「Failed to load resource」として出る。コンソールエラー件数だけで失敗と判断しない。
- `get-session` が 401 を返すのは、サーバーの期限検査（14日 idle・30日絶対）か停止の検出に当たった要求だけで、そのとき Cookie を消す。
- メール確認は通常の `launch`（配送 `unavailable`）では完了できない。`--synthetic` のrunだけが受信箱に確認リンクを書く。`seed-user --verified` はローカルD1を直接更新する前提データであり、`auth-verify-email` の証跡にしない。
- 確認リンクのTokenは1回だけ使える。シナリオを途中からやり直すときは新しい利用者で登録する。証跡のURLではTokenを `redacted` に置き換える。
- 同意のチェックを外したまま送信すると、`role=alert` に「利用規約とプライバシーポリシーの最新版に同意してください。」が出て、登録APIは呼ばれない。登録のシナリオでは送信前にチェックする。
- ボタン「ログイン」は送信中に「ログインしています…」へ変わる。名前は `exact: true` で指定する。
