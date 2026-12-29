---
feature: ai-compose
screens: mail, seisaku, nurie, illust, youroku, geki, shared-form, image-prep
---

# AI App の入力画面

Core 6 の各Appは、材料を入力し、個人情報の確認を経て実行を受け付け、結果を下書きとして編集する。現在は Feature Manifest の `runnable` がすべて false で、実Providerへの実行は公開していない。画面は入力・確認・編集と、受付不明や再確認などの状態表示を持つ。

## Sub-features

- `compose-mail` `/ai/mail`「メール返信を整える」。件名・本文の編集とコピー、確認済みの元出力の取込。
- `compose-seisaku` `/ai/seisaku`「製作レシピを整える」。
- `compose-nurie` `/ai/nurie`「ぬりえを整える」。画像生成の状態表示。
- `compose-illust` `/ai/illust`「イラストを整える」。
- `compose-youroku` `/ai/youroku`「指導要録を整える」。未公開の表示「この機能はまだ公開されていません」。
- `compose-geki` `/ai/geki`「劇の台本をつくる」。題名・あらすじ・配役一覧・場面ごとの台本・演出・準備のメモを項目ごとに編集・コピーする。配役の合計人数と出番を検査して注意を出す。下書きの保存・共有とホームのカードはまだない（HIRANO-620）。
- `compose-shared-form` `/ai/shared-form`「フォームの共通画面」。編集と版、共有。開発ビルド（`react-router dev`、`pnpm drive`）だけで登録し、本番ビルドでは「ページが見つかりません」になる。
- `compose-image-prep` `/image-prep`「画像を準備する」。1枚の画像の準備。カメラで撮った写真（JPEG）とPNGを選べ、サーバーの形でない画像は端末で長辺2048pxまでの最小PNG（IHDR・IDAT・IEND）に作り直す（状態表示「画像を確認しています…」、変換中も中止・選び直しが効く）。写真の向きを直し、撮影情報（EXIF・位置情報）は送らない。
- `compose-privacy` 全Appで見出し「個人情報の確認」とボタン「確認へ進む」「確認して続ける」。
- `compose-leave-guard` 入力中に離れると確認を出す（「編集を続ける」）。
- `compose-external-ai` 全Appで免責「AIの結果は下書きです。…緊急時の対応の代わりにはなりません。」を出す。外部AI送信の許可（`external_ai`）がない利用者には、入力欄の代わりに区画「外部のAI事業者へ送る許可」（送り先は「外部のAI事業者（Google・Anthropic）」）とボタン「許可してAIを使う」を出す。許可は `/settings` のカード「外部のAI事業者へ送る許可」で取り消せ、ログアウトしない。許可がない受付はAPIが403（`EXTERNAL_AI_CONSENT_REQUIRED`）。seed-user と drive の `registerVerified` は既定で許可を記録する（`seed({ externalAi: false })` で外す）。

## How to get to it (user POV)

- ホームのカードで「入力画面を開く」を選ぶ（minori AI は「準備中」で開けない）。
- ホームの区画「画像の準備」のリンク「画像を準備する」。
- AI結果の詳細から元の結果を開く（`/ai/mail?sourceRunId=...&organizationId=...`）。
- 入力画面ではナビの「ホーム」が選択中になり、見出しの上の「← ホームへ戻る」でホームに戻る。AI結果の詳細から開いたメール返信だけは、ナビの「AI結果」が選択中で、「← AI結果の詳細へ戻る」で元の結果の詳細に戻る。そこで「件名と本文の下書きを開く」を押したあとや、所属外の園の結果を指すとき、園の一覧をまだ確認できていないときは、ほかの画面と同じくホームに戻る。

## Driving it with verify-app

Preconditions:

- `seed-user --verified --garden 検証ひまわり園 --role owner` 済み。

- **外部AI送信の許可と免責。** `node scripts/verify-app.mjs run ai-external-consent`。許可していない新しい利用者で6画面を開き、区画「外部のAI事業者へ送る許可」と免責が出て入力欄（form）が出ないこと、AI受付のPOSTが0件であることを確かめる。`mail` で「許可してAIを使う」を押すと POST /api/v1/consents が201で入力欄が出て、ほかの5画面も入力欄と免責になる。`/settings` で「許可を取り消す」を2回（確認）押すと取り消しAPIが200で「許可していません」になりログインは続き、`mail` でまた許可を求める。`/legal/privacy` の表「外部の事業者に送る情報」に Google LLC（Gemini API）と Anthropic, PBC（Claude API）の行があり、AI 事業者と契約するのは園で、園の API キーで送る旨の文がある。
- **全入力画面の到達。** `node scripts/verify-app.mjs run screens-smoke`。7画面それぞれのタイトルとスクリーンショットを残す。
- **実行の成功。** `launch --synthetic` と `seed-user --verified --garden 検証ひまわり園 --role owner` のあと `node scripts/verify-app.mjs run ai-mail-generate`。最初に `mail` のテキストエリア「返信で伝える要点」の入力例が改行されて表示され、「\n」の文字が出ないことを確かめる。`mail › ボタン「確認へ進む」`「確認して続ける」で「入力内容を確認しました」、`mail › ボタン「返信文面を生成」`で受付202、合成Providerの件名「園庭開放の中止について」が「生成した返信文面」に出る。下書きエディタ（「下書きの編集と保存」）がエラーなしで開き、「下書きを保存しました。」になる。「園内に共有」を押すと「共有snapshot」に件名と本文が見出しつきで出て、JSONや共有IDは出ない。確かめたら「共有を解除」する。続けて `runs` の一覧と `run` の「結果本文」を確かめる。
- **メール返信の画面順。** `seed-user --verified --garden 検証ひまわり園 --role owner` のあと `node scripts/verify-app.mjs run ai-mail-order` を、`launch` と `launch --synthetic` の両方で実行する。上から「返信の材料を入力」、確認の結果、「返信文面の生成」の順に並び、手動の編集欄は最初は閉じていてボタン「件名と本文を自分で書く」（aria-expanded）で開く。生成なしの run ではボタン「返信文面を生成（準備中）」が押せず、説明が手動で書く入口を案内する。件名を入力している間は入口が押せず（位置は動かない）、空にすると再び押せて、押すと空の編集欄が閉じる。`--synthetic` の run では生成の下に「生成した返信文面」、その下に「下書きの編集と保存」が出て、手動で書く入口は消える。
- **生成の失敗と受付不明。** 同じ前提で `node scripts/verify-app.mjs run ai-mail-generate-error`（1280x800 と 320x640 でも回す）。最初に生成のPOSTへ400を返し、「生成の依頼は受け付けられませんでした」が画面内に出て通知へフォーカスが移り、入力が残ったまま「返信文面を生成」が押せることを確かめる。次に実行の取得応答を失敗の run に書き換え、「返信文面を作成できませんでした」が画面内に出て通知へフォーカスが移り、「返信文面を再生成」が押せることを確かめる。続けて再生成のPOSTへ400を返し、同じ通知が出て「返信文面を再生成」が押せることを確かめる。最後に生成APIへ500を返し、「受付されたか確認できません」が画面内に出て通知へフォーカスが移り、操作ボタンも画面内にあり、操作は「同じ内容で受付を確認」だけ、生成ボタンは止まり、生成のPOSTが各1回であることを確かめる。
- **劇・製作レシピ・要録の受付拒否。** `node scripts/verify-app.mjs run ai-text-generate-rejected`（専用の園を作る）。3画面それぞれで生成のPOSTへ400を返し、「生成の依頼は受け付けられませんでした」が「実行結果を取得できませんでした」と別の見出しで画面内に出て通知へフォーカスが移り、入力が残ったまま生成ボタンが押せることを確かめる。もう一度生成すると受付されて runId つきの実行結果へ進み、続く再生成のPOSTへ400を返すと、前の結果のまま同じ通知が出て再生成ボタンが押せることを確かめる。元の結果が見つからない再生成（404）は押し直しても通らないため、この通知にせず従来の扱いのまま。
- **園の AI キーが無いときの案内。** `node scripts/verify-app.mjs run ai-key-notices`（`launch --synthetic` のrun。専用の園を作る）。合成 Provider はキーが要らないので、園の一覧（`/api/v1/organizations`）の応答の `aiKeys` だけを「6つとも使えない」に差し替える。ホームの告知と札「AIの設定が必要」、作成画面6つの園の選択欄の下の「園のAIの設定が必要です。」、案内が出ていても入力できること、「AIの設定を開く」が園長（管理者）だけに出て設定の「AIのAPIキー」へ進むこと、職員には園長へ伝える文が出ることを確かめる。「もう一度確かめる」は園の一覧と生成の可否を取り直し、入力は消さない。サーバーの判断と受付の拒否が一致することは `apps/api/tests/ai-organization-key-runs.test.mjs` で確かめる。
- **園の AI キーが使えないときの受付拒否。** `node scripts/verify-app.mjs run ai-key-unavailable`（専用の園を作る）。メール返信とぬりえで生成のPOSTへ403 `ORGANIZATION_AI_KEY_UNAVAILABLE` を返し、園長（管理者）がAIの設定を確かめる案内と「もう一度確かめる」が出ること、差し込みを外して確かめ直すと入力し直さずに受付されることを確かめる。合成 Provider はキーが要らないので、実際にキーが無い園の受付と実行は `apps/api/tests/ai-organization-key-runs.test.mjs` で確かめる。
- **再生成と編集の引き継ぎ。** 同じ前提で `node scripts/verify-app.mjs run ai-mail-regenerate`。下書きの件名を編集して自動保存したあと、`mail › ボタン「返信文面を再生成」`の「編集内容を引き継ぎますか？」で「編集を引き継いで生成」を選ぶと、新しい run の下書き（改訂 1）が編集した件名になる。戻る表示は結果をこの画面で開いた順の番号（「1つ目の結果の編集へ戻る」、「いまは2つ目の結果です。」）で示し、内部の結果IDは出さない。番号が付くのは完了して編集を保持できた結果だけで（失敗・空の結果は数えない）、再読み込みやログインし直しで1から振り直す。「1つ目の結果の編集へ戻る」で最初の run の保存済み下書き（改訂 2）に戻り、「新しい生成結果を使う」では生成した件名になる。再生成の直後、新しい run の結果が出るまでエディタは前の run の下書きを表示しているので、改訂の番号で切り替わりを待つ。
- **履歴からの明示取込と、編集を上書きしないこと。** 同じ前提で `node scripts/verify-app.mjs run ai-mail-source-import`。生成した下書きの件名を編集して自動保存したあと、`run` の詳細でリンク「この結果を編集する」を押すと、`/ai/mail?sourceRunId=...` に「確認済みの元出力」が出る。元出力は生成した件名のままで、下書きのエディタはまだ開かない。「件名と本文の下書きを開く」を押すと、保存した編集の件名のままの下書きが開く。
- **製作レシピの再生成。** 同じ前提で `node scripts/verify-app.mjs run ai-seisaku-regenerate`。生成前に「タイトル」を入力して `seisaku › ボタン「製作レシピを生成」`を押すと、下書き（改訂 1）が入力したタイトルを引き継ぎ、「生成結果」の原文には合成Providerのタイトル「秋の落ち葉の貼り絵」が出る。下書きのタイトルを編集して自動保存（改訂 2）し、「製作レシピを再生成」を押すと、新しい run の下書き（改訂 1）が編集したタイトルを引き継ぐ。 最後に「園内に共有」を押し、「共有snapshot」が項目名の見出しつきで出てJSONや共有IDが出ないことを確かめてから「共有を解除」する。続けて `runs` の最新の項目から `run` を開き、「結果本文」も同じ見出しで出て、JSONと `local-result:…` が出ないことを確かめる。
- **指導要録の再生成。** 同じ前提で `node scripts/verify-app.mjs run ai-youroku-regenerate`。生成前に「文案」を入力し、「現在の3欄を次の生成に引き継ぐ」を選んで `youroku › ボタン「指導要録を生成」`を押すと、下書き（改訂 1）が入力した文案を引き継ぐ。「元AI出力」には合成Providerの文案が出る。下書きを編集して自動保存し、引き継いで「指導要録を再生成」を押すと編集を引き継ぐ。引き継ぎを外して再生成すると、生成した文案の下書きになる。新しい run の下書きに切り替わったことは、「元AI出力」の `data-run-id` で待つ（直前の下書きも改訂 1 のため）。 最後に「園内に共有」を押し、「共有snapshot」が項目名の見出しつきで出てJSONや共有IDが出ないことを確かめてから「共有を解除」する。続けて `runs` の最新の項目から `run` を開き、「結果本文」も同じ見出しで出て、JSONと `local-result:…` が出ないことを確かめる。
- **生成後の下書きカードの見た目。** `launch --synthetic` のあと `node scripts/verify-app.mjs run ai-draft-editor-layout`（シナリオが自分の園の owner を作るので、既定の利用者の AI結果に生成を残さない）。mail・seisaku・youroku で生成した後、幅 1280・390・320px で「下書きの編集と保存」が同じ画面の生成カードと左右・左の余白・見出しの大きさで揃い、「〇〇をコピー」と入力欄が6px以上離れ、操作ボタン同士はほかのカードのボタン列と同じ12px、件名・タイトル・時間の欄は短い値なら1行の高さ（64px以下）、長い値（改行入り）では欄が伸びて全文が見える。幅ごとにカードの上端とボタン列、最後に長い値の欄のスクリーンショットを残す。
- **ナビの選択と戻り先。** `node scripts/verify-app.mjs run ai-compose-return`（`--viewport 320x640` でも同じ）。5つの入力画面でナビの「ホーム」が選択中で、「← ホームへ戻る」で「おかえりなさい。」に戻る。AI結果の詳細から開いたメール返信の「AI結果」選択、「← AI結果の詳細へ戻る」を押して元の結果に戻ること、下書きを開いたあとはホームに戻ることは `ai-mail-source-import` が確かめる。
- **劇脚本の生成と編集。** 同じ前提で `node scripts/verify-app.mjs run ai-geki-generate`。学年「年少（3歳児）」、人数6、長さ「5分程度」とテーマを入れて確認し、「劇脚本を生成」を押すと、題名「よいしょ、おおきなかぶ」、配役一覧（おじいさん・いぬ・ねずみ）、2つの場面が出る。題名を編集して「役を足す」で役「かぶ」を足すと、人数の不一致（7人と6人）と出番のない役の注意が出る。ナビ「ホーム」で破棄の確認が出て「編集を続ける」で残り、「劇脚本を再生成」で新しい run の下書きに置き換わる。
- **App Store の画面写真。** `pnpm store:screenshots` が合成モードの run を起動し、見本の利用者（`hana@example.com`）で `app-store-screenshots` を `--device iphone-6.9` と `--device ipad-13` で回し、6画面の PNG の画素数と透過なしを確かめる。suite では既定の画面の大きさで同じ経路を通す。手順と結果の見方は `docs/app-store-listing.md`。
- **ぬりえ・イラストの画像生成。** `launch --synthetic`（または `docs/cloudflare-development.md` の「AI生成の受付と実行」にある `nurie`・`illust` の設定で `launch --ai-env`）し、確認済み・園ありの利用者で `node scripts/verify-app.mjs run ai-image-generate`（`--viewport 320x640` でも同じ）。nurie・illust とも、題材を入力して確認すると生成ボタンが押せ（「（準備中）」ではない）、生成すると受付202のあと保存した画像が 1024×1024 で表示され、「PNGをダウンロード」で `minori-image.png`（PNG）が保存され、ボタンの矢印がチェックに変わって（`.jelly-done-mark[data-done]`。動く絵は madeofjelly、reduced-motion では静止したチェック）約2秒で矢印に戻る。再生成のあと、ダウンロードを 500 にすると「ダウンロードできませんでした」が出て矢印のまま。「別のぬりえを生成」「別のイラストを生成」は元の Run を親にした別の Run になり、`runs` に4件が並び、`run` でも画像が出る。画像は合成の Gemini 応答（白い PNG）で、品質の証跡にしない。
- **見出しと注意書き、最初の入力欄。** `node scripts/verify-app.mjs run ai-compose-first-field --viewport 320x640`。5つの入力画面とも、見出しの下に1行の要点だけを出す閉じた注意書き（`details`）が1つあり、園カードの高さを除くと、最初の入力欄（mail「受信したメール」、seisaku「素材」、nurie「テーマ」、illust「内容」、youroku「学年」）の上端がモバイルナビより上にある。mail の注意書きの要点を押すと詳細が開く。園カードの高さは別イシューで扱うため除いて測る。
- **押せないボタンの見た目。** `launch`（`--synthetic` では mail の確認前の生成ボタンを見る）と `seed-user --verified --garden 検証ひまわり園 --role owner` のあと `node scripts/verify-app.mjs run disabled-buttons`。設定でライトとダークを選び、それぞれで `mail › ボタン「返信文面を生成（準備中）」` と、画像を選ぶ前の `image-prep › ボタン「この園へアップロード」`「選択を解除」、唯一の owner の `members › ボタン「退会」`、ホームの AI App カードの「準備中」（あれば）が、透明度で薄めない灰色の面と破線の輪郭（`--app-disabled-*`）になり、押せる主ボタン「確認へ進む」と違う面の色で、文字と面のコントラストが4.5:1以上であることを確かめる。
  - ライトでは、押したときの縮みも確かめる。マウスを押したまま離す前に対象の外へ動かし、対象に click が届かないことを確かめる。押す処理は `scenarios/support/press.mjs` を `button-press` と共有する。
  - 押せる部品ボタン `mail › ボタン「確認へ進む」`（`.compose-secondary`）は、押している間 `transform` が `matrix(0.97, 0, 0, 0.97, 0, 0)` になる。
  - 無効な生成ボタンと `members › ボタン「退会」`（`.management-row__actions`）は、`:active` になっても `none` のまま。無効なボタンでは、Chromium で実行していることを先に確かめる。
  - どれも離したあと `none` に戻る。押している間の画面を `step` に残す。
- **主ボタンと副ボタンの大きさ。** `seed-user --verified --garden 検証ひまわり園 --role owner` のあと `node scripts/verify-app.mjs run form-button-size`。幅 1280 と 320 で、5つの入力画面のボタン「確認へ進む」と生成ボタン、mail の「確認して続ける」、shared-form の「確認へ進む」「確認して続ける」が `:root` の変数どおり高さ 48px 以上、幅 1280 では 208px 以上、幅 320 では横幅いっぱいになる。副ボタン（mail「入力に戻る」「件名と本文を自分で書く」、shared-form「新しく作成」）は高さ 44px 以上の文字幅で、主ボタンの最小幅まで広がらない。規則は `docs/implementation/button-size.md`。
- **個人情報らしい入力の案内（mail）。** 同じ前提で `node scripts/verify-app.mjs run ai-mail-privacy-hints`（`--viewport 320x640` でも同じ）。名前・電話番号・メールアドレスを含む材料で「確認へ進む」と、見出し「個人情報の確認」の下に種類ごとの案内（例「電話番号らしい文字があります（●●●-●●●●-●●●●）」）が出て、元の文字は見えず、ボタン「確認して続ける」は押せる。日付・時刻・金額・年齢だけの材料では案内を出さず、今までの文言だけになる。判定は端末内の `apps/client/app/privacy-hints.ts` で、確認の表示まで API へ送信しない。
- **個人情報らしい入力の案内（mail 以外の5画面）。** 同じ前提で `node scripts/verify-app.mjs run ai-compose-privacy-hints`（`--viewport 320x640` でも同じ）。劇・製作レシピ・要録・ぬりえ・イラストで、`support/compose-inputs.mjs` の入力では「個人情報の確認」に案内が出ず今までの文言だけ。1つの欄を個人情報らしい文字（劇「配役の希望」に名前、製作「素材」に郵便番号と住所、要録「今年のエピソード」に名前と電話番号、ぬりえ「テーマ」に名前と動物の呼び名（動物の呼び名は数えない）、イラスト「内容」にメールアドレス）に変えると、画面ごとの文言の下に `#<画面>-privacy-hints` の案内（例「名前らしい文字があります（●●●くん）」）が出て、元の文字は見えず、「確認して続ける」は押せて `aria-describedby` が案内を指す。押すと確認の段が閉じ、ここまで API へ送信しない。確認の段は mail と共通の部品 `apps/client/app/compose-privacy-check.tsx`。
- **確認の段のフォーカス（6画面）。** 同じ前提で `node scripts/verify-app.mjs run ai-compose-check-focus`（`--viewport 320x640` でも同じ）。劇・製作レシピ・要録・ぬりえ・メール返信・イラストで、ボタンを Enter で押す。必須の欄を1つ空にして「確認へ進む」とその欄へ、同じ欄を4097文字にして「確認へ進む」と上限を伝える文（例「素材は4096文字までです。」。劇だけ「1〜4096文字で入力してください。」）が出てその欄へ移り入力が残ること、埋めて「確認へ進む」と「個人情報の確認」の見出し（`tabindex="-1"`、次の Tab は「確認して続ける」）へ、「入力に戻る」で最初の入力欄へ、「確認して続ける」で次の段の見出しへフォーカスが移る。要録は生成できるとき確認済みの段がないので「指導要録の生成」の見出しへ移る。ぬりえの確認済みの段には「入力に戻る」がない。要録の生成カードの「入力に戻る」は、入力欄と同じく生成中は押せない。移し先は共通の `apps/client/app/compose-check-focus.ts`。
- **作成画面の動き（mail）。** `launch --synthetic` のあと `node scripts/verify-app.mjs run compose-motion`（シナリオが自分の園の owner を作る）。伏せ字ヒントは `motion-drop`（`--motion-base`）で軽く下りる。生成の受付を手で止めている間、結果欄の先頭に `.generation-progress`「下書きを作っています」と経過秒（0秒から1秒ずつ進む。`aria-hidden` で読み上げに流さない）が出て、文字の上を `::after` の光が `motion-shimmer`（`--motion-shimmer`）で流れる。結果欄の後ろで脈打つ光は重ねない。下書きの段落（見出し・説明・各欄・操作の列）は `motion-fade` で 60ms（`--motion-stagger`）ずつ遅れて現れ、欄そのものは `motion-rise` で上がる。あとから出る `role` 付きの通知は遅らせない。「件名をコピー」で見える文字が「コピーしました」に変わり、絵が弾んで一度チェックになり、元の絵へ戻る（madeofjelly、約1.4秒）。ボタンの幅、読み上げの名前、通知の数は変わらない。離脱確認を「編集を続ける」で閉じると `data-closing` が付いて沈み、背景が `motion-fade-out`（`--motion-close`、150ms）で薄れ、押してから 400ms 以内に消えて入力が残る。reduced-motion ではヒントが `motion-fade` になり、離脱確認は沈まずに透明度だけで閉じる。
- **ボタンの絵の動き（Jelly）。** `launch --synthetic` のあと `node scripts/verify-app.mjs run jelly-buttons`（シナリオが自分の園の owner を作る）。生成・版の保存・共有のボタンはマウスで押すと絵（`.jelly-icon`）が弾み、キーボードの操作、無効なボタン、reduced-motion では動かない。コピーと保存の印（`.jelly-done-mark`）は成功したときだけ `data-done` が付いてチェックに変わる。動きは `support/jelly.mjs` の `expectJelly` が、操作のあと元の形に戻って止まるまでフレームごとに形を読んで数える。
- **生成中の表示（mail 以外の5画面）。** `launch --synthetic` のあと `node scripts/verify-app.mjs run generation-progress`（シナリオが自分の園の owner を作る）。劇・製作レシピ・要録・ぬりえ・イラストで受付の POST を手で止め、結果欄の先頭に「下書きを作っています」（ぬりえ・イラストは「画像を作っています」）と経過秒が出て「1秒」に進み、文字の上を `motion-shimmer` の光が流れることを確かめてから流し、結果が出たら表示が消える。文字の左の絵（文章は鉛筆、画像は絵。`.generation-progress__icon`）は、劇とぬりえで、くり返しの2回分より長く見張り、2回以上動き直すことを確かめる。イラストは reduced-motion で回し、光（`::after`）がなく、絵も動かず、文字と秒だけが出て秒が進むことを確かめる。受付が確かめられない間と、保存した結果の読み込み中には出さない（`textRunGenerating`・`imageRunGenerating` の試験）。画面ごとの入力は `support/compose-inputs.mjs`、受付を止めて流すのは `support/held-acceptance.mjs`。
- **生成が終わったときのチェック。** `launch --synthetic` のあと `node scripts/verify-app.mjs run generation-done-mark`（`--viewport 320x640` でも同じ。シナリオが自分の園の owner を作る）。6画面とも、生成を押してから成功した結果が出たときだけ、結果の見出しの右に小さなチェック（`.generation-done-mark`、`aria-hidden`、見出しの文字を超えない大きさ）が1つ出て、一度だけ動いて止まる（madeofjelly。`support/jelly.mjs` の `expectJellyArrival` が、Jelly の準備が済んでから、生成待ちのくり返しの間隔より長くフレームごとに形を読む）。製作レシピとイラストは reduced-motion で回し、動かさずに出す。劇で「劇脚本を再生成」を押すと前のチェックが消え、新しい結果が成功するとまた出る。ブラウザの戻るで「破棄して移動」を選び前の結果へ戻ると出さない。劇とぬりえで再読み込みすると、保存済みの結果にはチェックを出さない。実行の取得応答を書き換えて、mail は失敗（「返信文面を作成できませんでした」）、ぬりえはキャンセル（「この実行はキャンセルされました」）で終わったときに出ないことを確かめる。この画面で生成を見届けたかどうかは `apps/client/app/generation-done.ts` の状態（この画面で受け付けた実行が成功したときだけ出し、再生成・失敗・キャンセル・受付の拒否・別の結果へ移った実行には二度と出さない）が持ち、`tests/generation-done.test.mjs` が状態の移り変わりを確かめる。
- **入力と確認（mail 以外）。** シナリオは未作成。各画面の見出しとボタン名は[機能マップ](../../../../docs/harness/feature-map.md)の「画面ごとのUI要素」を使う。

## Gotchas

- 通常の `launch` では `runnable` が false のため、実行の成功は画面から確かめられない。`--synthetic` のrunでは `mail`・`seisaku`・`youroku`・`geki`・`nurie`・`illust` が実行できる。テキストの出力は機能ごとの固定の合成文面（contracts の各 FIXTURES の1件目）、画像は Gemini 画像 Adapter に合成の Gemini 応答（白い 1024×1024 の PNG）を返した結果。品質や実Providerの挙動の証跡にしない。`--ai-env` でも合成Providerを設定すれば同じく実行できる。renraku の実行は未対応。
- 実Provider・実費の呼び出しはしない。ローカルの API には Provider の鍵を設定しない。
- 離脱確認はブラウザの `beforeunload` とアプリ内ダイアログの2種類がある。`page.goto` での移動は前者を起こす。アプリ内ダイアログは `garden-switch-leave` で確かめる（ナビのリンクで移動する）。生成した下書きを保存し、材料が生成時のままなら、mail・seisaku・youroku はどちらの確認も出さない。保存後に材料を書き換えると両方出る。下書きの編集を保存できなかったときも、材料が空でもアプリ内ダイアログが出る。「保存内容を再読込」の後も、再読込前の未保存の編集を反映か破棄するまで出る。これらは `ai-compose-saved-leave` で確かめる。ブラウザの戻る・進む（SPA の移動）はアプリ内ダイアログを出し、`beforeunload` は出さない。Escape は「編集を続ける」と同じで、hash だけの移動は確認を出さない。これは `ai-mail-leave-history` で確かめる。
- 合成Providerのメール出力は件名と本文に分かれた形なので、「確認済みの元出力」は「件名と本文の下書きを開く」を出す。分かれていない古い形の結果で出る「元出力を本文欄へ入れる」と、本文があるときにそれを押せなくする表示は、合成モードでは作れず未対応。
