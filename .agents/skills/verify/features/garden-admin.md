---
feature: garden-admin
screens: members, invitation
---

# 園の管理と招待

owner と admin は「園の管理」でメンバーと招待履歴を見て、メールアドレスを指定して招待を送る。招待は再送・取消でき、招待された人は招待リンク `/invitation/:invitationId` から受け入れる。member には管理画面を見せない。

## Sub-features

- `members-list` 見出し「メンバー」の一覧。owner は他のメンバーを owner に昇格でき（確認ダイアログ）、owner が2人以上なら自分を admin・member に降格できる。最後の owner の Role と「退会」は理由つきで止める。自分の行の「退会」は「自分の退会はこの画面では行えません。」で止める。admin には owner の選択肢を出さず、owner の行は理由つきで止める。
- `members-invite` 見出し「メンバーを招待」のフォームとボタン「招待を送信」。
- `members-invitations` 見出し「招待履歴」の一覧とボタン「再送」「取消」（取消はブラウザの確認ダイアログ）。
- `members-forbidden` member には `role=alert`「園の管理画面は園長（管理者）と副管理者のみ利用できます。」。
- `members-export` owner だけに見出し「園の管理データを書き出す」と形式（Markdown・JSON）とボタン「書き出す」。メンバー・受け入れ待ちの招待・保持期間・共有された内容を保存し、職員の非共有の下書き・結果は含めない。admin・member には出さず、API も 403。
- `invitation-accept` 招待リンクで見出し「園への招待があります」とボタン「招待を受け入れる」。別メール・期限切れ・取消済みは受け入れられない。

## How to get to it (user POV)

- ナビ「園の管理」を選ぶ。
- 招待メールのリンク（`/invitation/<id>#token=...`）を開く。ローカルでは `launch --synthetic` の受信箱から得る。API の応答には Token を含まない。

## Driving it with verify-app

Preconditions:

- owner: `seed-user --verified --garden 検証ひまわり園 --role owner`。
- member の拒否を見るときは別の利用者を `--role member` で seed する（`--garden` は新しい園を作るため、同じ園に入れる操作は未対応）。

- **書き出し。** `node scripts/verify-app.mjs run data-export`。シナリオが owner・admin・member を作り、member が `runs` で自分の履歴を Markdown で保存するとボタンの矢印がチェックに変わって約2秒で戻り、書き出しの POST を 503 にすると矢印のまま「書き出せませんでした」になること、owner が `members` で園の管理データを JSON で保存し、admin には書き出しが出ず API でも 403 になることを確かめる。
- **書き出し中に規約の版が上がった後。** `node scripts/verify-app.mjs run export-consent-required`。シナリオが園の owner を作って `runs` を開き、`changeAfterAnswers(expireTermsConsent, owner)` で規約・ポリシーの同意を取り下げた状態（Session は残す）にしてから「書き出す」を押す。API は 403 `CONSENT_REQUIRED` で、画面は「書き出せませんでした」ではなく同意の画面になる。同意すると同じ `runs` に戻り、書き出して保存できる。
- **日だまりの見た目と動き。** `node scripts/verify-app.mjs run management-hidamari`（`launch --synthetic` のrun、シナリオが利用者を作る）。招待を送ると、その行だけが入りの動き（`motion-rise`）と光（`::after` の `motion-glow`）を持ち、光が終わると印 `data-arrived` が外れる。reduce では新しい行は動かず光だけ残り、前に招待した行は光らない。設定・利用状況・新設申請・運営の画面も幅 1280・320 で残し、表示テーマのつまみの滑りも見る。2段階認証の入力欄の揺れは `auth-two-factor` が見る。
- **管理画面。** 見た目と動きは上の `management-hidamari` が見る。操作だけの専用シナリオはない。`garden-invitation-accept`・`garden-invitation-manage`・`garden-switch-leave` が owner で `/members` を開き、見出し「メンバーを招待」まで確かめる。`garden-invitation-accept` と `garden-invitation-manage` は、招待履歴の領域（`region`「招待履歴」）も参照する。見出し「園の管理」と見出し「メンバー」はシナリオでは確かめていないので、必要なら owner でナビ「園の管理」を開いて `step` で残す。
- **招待の送信と受け入れ。** `launch --synthetic` と owner の seed のあと `node scripts/verify-app.mjs run garden-invitation-accept`。`members › ボタン「招待を送信」`で201、招待履歴の行に「配送済み」。`login › ボタン「この端末からログアウト」`で owner を終え、招待先を画面から登録・メール確認・ログインする。受信箱の招待リンクを開くと URL の fragment は消え、受け入れ前なので上部に「所属する園がありません」の札が出る。`invitation › ボタン「招待を受け入れる」`で園の一覧を読み直して札が消え、`role=status` が「「<招待元の園>」に参加しました。」になる（読み直している間は「招待を受け入れました。園の所属を更新しています。」、先に別の園へ所属している人は「招待を受け入れました。」。読み直しに失敗したら「招待を受け入れました。」になる）。リンク「ホームを開く」でホームに招待元の園名が出る。
- **招待の管理と member の拒否。** 同じ前提で `node scripts/verify-app.mjs run garden-invitation-manage`。「招待を送信」は `role=status`「<宛先> に招待を送信しました。」。同じ宛先へもう一度「招待を送信」すると 409 で、`role=alert`「<宛先> にはすでに招待中です。招待履歴の「再送」から送り直してください。役割を変えるときは、取り消してから招待し直してください。」が出て、招待履歴の行も招待リンクも増えない。送信直後の `members › ボタン「再送」` は `role=alert`「再送間隔が短すぎます。しばらく待ってください。」で、新しい招待リンクは届かない。`members › ボタン「取消」` は確認ダイアログを中止すると取り消されず、確定すると行が「取消済み」になり、`role=status`「<宛先> への招待を取り消しました。」が出て「再送」が押せなくなる。61秒待ってからの「再送」は 202 で、行に「<宛先> に招待を再送しました。」が出て、受信箱に新しい招待リンクが届く。招待先を登録・確認・ログインし、再送前の古いリンクで「招待を受け入れる」と `role=alert`「招待リンクが無効か、招待先と異なるアカウントです。」、新しいリンクでは「「<招待元の園>」に参加しました。」。受け入れた member で `/members` を開くと `role=alert`「園の管理画面は園長（管理者）と副管理者のみ利用できます。」。再送の間隔待ちがあるので約80秒かかる。
- **owner の移譲。** `launch --synthetic` のあと `node scripts/verify-app.mjs run garden-owner-transfer`（シナリオが自分の owner と園を作る）。最後の owner の行は Role と「退会」が止まり「最後の園長（管理者）のため、降格・退会できません。…」を出し、APIへ直接送った自分の降格も403。招待した職員を受け入れさせ、`members › 「<名前>さんの役割」` で owner を選ぶと確認ダイアログに「園の削除・保持期間の変更ができます」が出る。中止すると member のまま、確定すると200で owner が2人になり、自分の Role が選べる（自分の「退会」は理由つきで止まったまま）。自分を admin にすると確認ダイアログのあと200、一覧と「所属する園」を読み込み直して「副管理者」の表示になり、owner の選択肢は消え、移譲先の owner の行は「園長（管理者）の役割の変更と退会は、園長（管理者）だけが行えます。」で止まる。移譲先でログインし直すと、最後の owner として降格と「退会」が止まる。
- **招待を受け付けない場合（期限切れ・別メール・参加済み）。** `launch --synthetic` のあと `node scripts/verify-app.mjs run garden-invitation-refusals`（シナリオが owner・admin・招待先を作る）。シナリオの `expireInvitations(利用者, 園)` が、その園のその宛先の受け入れ待ちの招待の送信・更新・期限の時刻を「有効期間と1分」だけ前へずらすと、招待履歴は「期限切れ」になり、本人の受け入れは 409「この招待の期限が切れています。」。別のメールの利用者は 403「招待先と異なるアカウントです」。受け入れ前に開いた画面を残して別のタブで受け入れ、残した画面で受け入れ直すと 409「この園にはすでに参加しています。」になり、「所属する園がありません」の札が消える。admin は新しい宛先へ招待を送れ、参加済みの宛先への招待は 409「このメールアドレスはすでに所属しています。」。admin から見た owner の行が変更できないことは `garden-owner-transfer` で確かめる。招待の送信と受け入れの操作は `scenarios/support/invitations.mjs` の共通部品を使う。
- **member の拒否（単独）。** member でログインして `/members` を開き、`role=alert` の文言を確かめる。

## Gotchas

- 招待の受け入れには招待Tokenが必要。通常の `launch` では配送が未接続で、送信は「配送設定が未接続のため、招待を送信できません。」になる。`--synthetic` のrunを使う。
- 招待を送信しても、フォームには成功の `role=status` が残らない。結果は招待履歴の行（宛先と「配送済み」）で確かめる。同じrunでは前の招待も並ぶため、宛先の行に絞る。
- `付与する役割` は `getByLabel` では選べない（ラベルに選択肢の文字が含まれる）。`getByRole("combobox", { name: "付与する役割" })` を使う。
- `seed-user --garden` は呼ぶたびに新しい園を作る。同じ園に複数人を入れる前提データは未対応。
- 取消・owner への昇格・自分の降格の確認はネイティブの `confirm`。Playwright では `page.once("dialog", ...)` で受ける。
- 再送は前回の配送から60秒たつまで拒否される（`INVITATION_RESEND_INTERVAL_MS`）。成功を確かめるシナリオは61秒待つ。
