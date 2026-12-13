---
feature: home-shell
screens: home, not-found
---

# ホームとアプリの枠

ログイン後のホームは、挨拶、所属する園の選択、7つのAI Appのカードを表示する。全画面共通の枠（サイドバー、上部バー、モバイルの下部ナビ）から「ホーム」「園の管理」（園長・副管理者のみ）「AI結果」「園の共有」「設定」へ移動する。

## Sub-features

- `home-greeting` 見出し「おかえりなさい。」と利用者名を表示する。
- `home-garden` 「所属する園」に園名と役割を表示し、選んだ園を「表示中の園」にする。園の取得に失敗すると「もう一度確認する」を出す。
- `home-apps` 見出し「使いたいサポートを選ぶ」の下に7つのカードを並べ、入力可能なAppは「入力画面を開く」、準備中は「準備中」を表示する。カードの札は `/api/v1/features` と園の状態から「生成できます」「入力のみ」「入力画面あり」「園の確認が必要」「準備中」を出す。
- `home-favorites` 各カードの下のボタン「お気に入り」（☆／★、見える文言は状態によらず「お気に入り」で、読み上げ名はそれを含む「<App名>をお気に入り」、`aria-pressed`）でお気に入りにすると、そのカードが先頭にまとまる。お気に入りのカードには「前へ」「後ろへ」（読み上げ名「<App名>を前へ移動」など）が出て、キーボードでも並べ替えられる。端と保存中は `aria-disabled="true"` で押せない表示にし、並べ替えたあともフォーカスは同じボタンに残る。設定は本人の `user_preferences`（`GET`・`PUT /api/v1/user-preferences/home-apps`）に保存し、再読み込みや別の端末でも同じ並び。準備中のAppもお気に入りにできるが、ボタン「準備中」は押せないまま。保存に失敗すると元の並びに戻し「お気に入りを保存できませんでした。」、読み込みに失敗するといつもの並びで「お気に入りを読み込めませんでした。」を出し、操作は出さない。読み込み中は操作を押せない表示で出す（読み込み後にカードの高さが変わらない）。保存の応答は待ち続けず、利用者が替わるか画面を離れると打ち切る。
- `home-image-prep` AI Appの一覧の下の区画「画像の準備」に、minori AI（準備中）で使う予定の画像を表示中の園へアップロードできること、画像は30日保存され、いまはどのAI Appにも渡さないことを書き（`/image-prep` の説明も同じ文）、リンク「画像を準備する」で `/image-prep` へ移る。
- `home-ai-notice` 挨拶の横の告知は、全Appが生成できて園が選ばれているときは出さない。生成できないAppがあれば名前と影響（入力だけ開ける／まだ開けない）を、園がなければ実行できない理由を、機能一覧の取得に失敗したら「もう一度確認する」を出す。確認中は出さない。幅 32rem 以下では、挨拶の下の一文（`.home-hero__lead`）と「7 Apps」の数を隠し、告知・AI Appの区画・カードの余白を詰める。告知の文は省かない。「7 Apps」は見た目だけ隠し、読み上げには残す。詰め方はホームの AI App の区画（`.home-apps`）とカードに限り、ほかの画面の `.app-section`・`.section-heading` には効かない。
- `shell-navigation` 「メインナビゲーション」（幅が広いとき）と「モバイルナビゲーション」（狭いとき）で画面を移動し、現在地に `aria-current=page` を付ける。「園の管理」は、所属する園のどれかで園長か副管理者のときだけ出す。職員だけの利用者と園のない利用者には出さず、ほかの4つ（「ホーム」「AI結果」「園の共有」「設定」）だけを並べる。画面を移って園情報を取り直している間と取得に失敗したときは、同じ利用者の直前の判定を使う（この文書を開いている間だけ覚える）。初めての取得が終わるまでは出さない。
- `shell-skip-link` 「本文へ移動」で `#main-content` へ飛ぶ。
- `shell-not-found` 一致しないURLは、ログインの有無にかかわらず見出し「ページが見つかりません」とリンク「ホームへ戻る」を出す（タイトル「ページが見つかりません | minori」）。準備中の機能のURL（`/ai/unlimited`）は見出し「minori AIは準備中です」を出す。利用者名や園の情報は出さない。
- `shell-press-feedback` ボタン（`button` 要素）と `primary-link` は、押している間だけナビと同じ 120ms `cubic-bezier(0.23, 1, 0.32, 1)` で `scale(0.97)` に縮み、離すと戻る。無効なもの（`disabled` または `aria-disabled="true"`）と、`prefers-reduced-motion: reduce` では縮まない。この規則は `:where()` で詳細度を 0 にしてあり、部品ごとの CSS が `transform` を指定していればそちらが優先する。部品ごとの `:active` の規則（AI App 入力画面の生成ボタンなど）は無効なときも縮むことがあり、HIRANO-606 で直す。
- `shell-launch-intro` 起動の URL が `/` のとき、ホームの上に起動演出を重ねる。初回（端末の localStorage `minori:launch-intro-seen` がない）は A：オレンジの文字のないマークが息をするように光り、上へスワイプすると指を離した速さで飛んでホームが現れる。距離（画面の高さの25%）も速さ（0.5px/ms）も足りなければ元に戻り、マーク（読み上げ名「はじめる」のボタン）のタップでも始まる。A を終えるか飛ばすと既読になる。2回目以降は C：操作なしで約1秒、マークから光が広がって開く。どちらもボタン「スキップ」と（C は）画面のタップで、A は Escape でも飛ばせる。A は演出の枠にフォーカスを移し（閉じたあとは通常の読み込みと同じく文書の先頭から）、操作なしで閉じる C はフォーカスを動かさない。終わりは退場の keyframes の終了で決め、来なくても予定の時間の1秒後に閉じる。退場の長さと遅れはコンポーネントが CSS 変数で渡す（reduced-motion だけ CSS が 200ms に置き換える）。演出中はページのスクロールを止め、全体の button の hover・押下の色と縮みは演出のボタンに付けない。同じ起動の中（sessionStorage `minori:launch-intro-session` がある）の再読み込みや `/` への移動、`/` 以外の URL での起動では出さない。演出中は下の画面を `inert` にする。`prefers-reduced-motion: reduce` では揺れ・光の広がり・飛ぶ動きを止め、200ms の切り替えにする（引いている間もマークは動かさない）。localStorage に書けない端末は既読を残せず、毎回 A になる。マークの部品は `launch-intro/launch-mark.tsx` の1か所。A は `first-launch-intro.tsx`、C は `returning-launch-intro.tsx`、共通の枠は `launch-intro-overlay.tsx`。
- `shell-render-error` 画面の描画中の例外は、root のエラー境界が見出し「問題が発生しました」とボタン「再読み込み」、リンク「ホームへ戻る」を出す。例外の内容やスタックトレースは出さない。

## How to get to it (user POV)

- ログイン後にリンク「minori」（`aria-label="minori ホーム"`）を選ぶ。
- 任意の画面でナビの「ホーム」を選ぶ。
- 未ログインで `/` を開くと、ホームの代わりにログイン・登録への入口が出る。
- 存在しないURLを直接開く、または古いリンクを開くと `not-found` になる。

## Driving it with verify-app

Preconditions:

- `node scripts/verify-app.mjs seed-user --verified --garden 検証ひまわり園 --role owner` 済み。

- **ホームと園。** `node scripts/verify-app.mjs run home-signed-in`。見出し「おかえりなさい。」と園名「検証ひまわり園」が見え、AI Appのカードの札と告知が `/api/v1/features` の応答と一致し（合成モードでは mail・seisaku・youroku が「生成できます」）、区画「画像の準備」の説明が見え、リンク「画像を準備する」で `/image-prep` の見出し「画像を準備する」に移って「← ホームへ戻る」で戻り、ナビ「設定」で `/settings` の見出し「設定」に移る。
- **役割によるナビと設定の出し分け。** `node scripts/verify-app.mjs run staff-navigation --viewport 1280x800`（`390x844` でも回す）。シナリオが同じ園の owner・admin・member を作る。member はナビに「園の管理」がなく4つのリンクだけで、設定に「利用状況を確認する」と見出し「会話の保持期間」がない。admin はナビ「園の管理」と「利用状況を確認する」があり、「会話の保持期間」はない。owner は3つともある。ナビ「設定」で移った直後（園情報の取り直しを待たずに）も、「園の管理」の有無が変わらないことを確かめる。
- **狭い画面のナビ。** `node scripts/verify-app.mjs run home-signed-in --viewport 320x640`。「モバイルナビゲーション」が表示される側として使われる。
- **お気に入りと並べ替え。** `node scripts/verify-app.mjs run home-favorites`（`--viewport 320x640` でも同じ）。劇脚本メーカー（準備中）と指導要録をお気に入りにすると追加順で先頭に並び、準備中のボタンは押せないまま。「指導要録を前へ移動」に `focus()` して Enter で押すと指導要録が先頭になり、フォーカスは同じボタンに残る。PUT を `page.route` で 503 に差し替えて「劇脚本メーカーを前へ移動」を押すと、元の並びに戻って「お気に入りを保存できませんでした。」が出て、フォーカスは同じボタンに残る。再読み込み後も同じ並びで、両方を外すといつもの並びに戻り、`GET /api/v1/user-preferences/home-apps` が空配列を返す。シナリオは最後にお気に入りを外すので、同じ利用者で何度でも回せる。
- **園が1つのときの1行表示。** `node scripts/verify-app.mjs run home-compact-garden`。シナリオが園1つの owner を作る。320px と 1280px のホームで、`region`「所属する園」に園名と役割が1行（幅 25rem 以下では「表示中の園」を読み上げ専用にする）（`.garden-panel__line` の高さが行の高さの2倍未満）で出て、見出しと「利用する園を選択」は出ない。最初の `.ai-app-card` のカード名（`h3`）の下端が見える範囲（画面の高さか下部ナビの上端）以内にあり、最初の画面に入る。告知（`#home-ai-notice-title`）が生成準備中のものであることと、札が「入力のみ」「準備中」のカードのApp名がすべて告知（`.home-hero__note`）の文に出ていることを確かめ、札の判定は `data-readiness`（`input_only`・`coming_soon`）で行う。告知が枠で切れていないこと（`scrollHeight`）と、読み込み直後にスクロールしていないこと（`scrollY` が 0）を確かめ、告知を出したまま測る。環境のフォント差（別環境の Chrome で約9px下に出た）を見込み、カード名の下端と見える範囲の下端の間に 16px 以上の余白を求める。各幅で、`/api/v1/features` の応答のままの回と、`page.route` で応答の全Appを `available: false` に書き換えた回（最も長い告知「AI Appの生成は準備中です」が出る）の2回を測るので、CI の合成モードでも最も長い告知を判定する。利用者名は seed の「検証ユーザー」（挨拶の名前が1行）を前提にする。320px の mail でも園が1行で出ることを確かめる。園が複数のときの見出しつきカードと切替は `garden-switch-leave` が確かめる。
- **園の切替と離脱確認。** `node scripts/verify-app.mjs run garden-switch-leave`。シナリオが owner の園と member の園の2つに所属する利用者を作る。`home › 「利用する園を選択」`で owner の園を選ぶと、ナビ「園の管理」で移っても選んだ園のままで、見出し「メンバーを招待」が出る。member の園に切り替えると `role=alert`「園の管理画面は園長（管理者）と副管理者のみ利用できます。」。`mail` で「受信したメール」を入力したまま園を切り替えると、ダイアログ「入力内容を破棄しますか？」（「園を切り替えると」）が出る。「編集を続ける」では入力も園もそのまま、「破棄して園を切り替える」では園が切り替わり入力が空になる。入力したままナビ「ホーム」を押すと、同じダイアログ（「この編集画面から移動すると」）が出る。「編集を続ける」で留まり、「破棄して移動」でホームに移る。
- **狭い画面と200%の文字。** `node scripts/verify-app.mjs run layout-reflow`。パラメータなしの全画面を、320px（文字100%）と、1280px・640px・320px（文字200%）で開き、`document.documentElement` の `scrollWidth` が `clientWidth` を超えないことを確かめる。`home`・`members`・`mail`・`verify-email` は形ごとにスクリーンショットを残す。
- **iOS のセーフエリア。** `node scripts/verify-app.mjs run safe-area`。CDP `Emulation.setSafeAreaInsetsOverride` で iPhone 17 Pro の縦（402×874、上 62px・下 34px）と横（874×402、左右 62px・下 21px）をかけ、それぞれで `/login`・`/register`・`/verify-email`・`/legal/terms` と、ログイン後の `/`・`/settings` を開く。リンク・ボタン・入力・見出し・本文・画像・`role=status` が上と左右のセーフエリアの内側にあり、`position: fixed` の中にあるもの（下部ナビ）の下端が下のセーフエリアの上にあることを確かめる。スクロールで届く本文は下の判定に含めない。「本文へ移動」は、フォーカス前は下端が 0px 以下、最初の Tab でフォーカスが移り、上端が上のセーフエリアより下。続けて各向きで `/ai/mail` に入力したままナビ「ホーム」を押し、確認ダイアログ「入力内容を破棄しますか？」が四方のセーフエリアの内側にあることを確かめて「破棄して移動」で抜ける。小数の丸めのため境界は 0.5px まで許す。開発ビルド限定の `/ai/shared-form` は測らない。Chromium は `viewport-fit=cover` がなくても上書きした値を `env(safe-area-inset-*)` に返すので、`viewport-fit=cover` の宣言は `tests/safe-area.test.mjs` が確かめ、iOS の WebView での見え方は本人が Simulator で見る。
- **見出しの折り返し。** `node scripts/verify-app.mjs run heading-line-break`。ログイン前の画面（`/login`・`/register`・`/verify-email`・`/legal/terms`・`/legal/privacy`・一致しないURL）と、ログイン後のパラメータなしの全画面・一致しないURL・`/ai/unlimited` を、幅 1280px・768px・320px で開き、h1・h2・h3 の各行を文字の位置から求める。1文字だけの行（句読点を除く）や、行頭の「ー」・小書きかな・句読点・閉じ括弧があれば失敗にする。同意画面（`consent`）と招待（`invitation`）の見出しは前提づくりが別に要るため測らない。各画面は、そのままの表示と、`word-break: auto-phrase` を効かせない表示（WebKit のように文節を知らない場合）の2通りで測る。どちらも Chromium での確認で、iOS の WebView（WebKit）は別に実機で見る。
- **見出しの文節の区切り（iOS 向け）。** `node scripts/verify-app.mjs run heading-phrase-breaks`。ログイン前の `login`・`register`・`verify-email`・`legal`（規約・プライバシーポリシー）・`home`（未ログイン）と、ログイン後の `home`・`mail`・`seisaku`・`nurie`・`illust`・`youroku`・`image-prep`・`shared-form` の h1 を、幅 1280・768・320px で開く。iOS の WebView と同じく `word-break: auto-phrase` が効かない状態にしてから、見出しが `PhraseText` で区切られていること、各行の境目が `<wbr>` か区切りの終わりに一致することを確かめ、行の分かれ方を操作の表に残す。文字200%では、文節が1行に入らないとき文節の途中でも折れてよい（はみ出しを防ぐ `overflow-wrap: anywhere` を優先する）。
- **一致しないURL。** `node scripts/verify-app.mjs run unmatched-url`。未ログインで `/does-not-exist` を開くと見出し「ページが見つかりません」、「ホームへ戻る」で未ログインの入口に戻る。`/ai/unlimited` は見出し「minori AIは準備中です」。ログイン後に `/runs/a/b` を開くと同じ見出しで、利用者のメールアドレスは出ず、「ホームへ戻る」で「おかえりなさい。」に戻る。描画中の例外は実アプリで起こす入口がないため、`tests/route-fallback.test.mjs` がルーターを通した描画で確かめる。
- **戻るリンク。** `node scripts/verify-app.mjs run back-link`（`--viewport 320x640` でも同じ）。シナリオが園の owner を作り、`mail`・`usage`・`image-prep`・`shared-form`・`run`（存在しない結果の「AI結果が見つかりません」）・`shared-artifact`（存在しない共有の「共有が見つからないか、表示する権限がありません」）をライトとダークで開く。見出しの上のリンク「← ホームへ戻る」（`usage` は「← 設定へ戻る」、`run` は「← AI結果の一覧へ戻る」、`shared-artifact` は「← 園の共有へ戻る」）が1つだけあり、共通の部品 `BackLink`（クラス `back-link`）で、h1 より上にあり、色が `--app-link` と一致し、文字の大きさ・下線が全画面で同じことを確かめ、押して戻り先に移る。余白は、リンクの文字の下端（文字の `Range` の矩形）から次の要素（見出し。`image-prep` は小見出し）の上端までを測り、全画面で 0.9rem（14.4px）±2px かつ画面間の差が 1px 以内であることを確かめる（±2px はフォントの字面と行の高さの差を見込んだ幅）。押せる範囲は高さ 44px 以上で、文字を含み、上端・下端・左右で `elementFromPoint` がリンクに当たり、次の要素の上端より下にはみ出さず、次の要素の中央がリンクに覆われていないことを確かめる。ほかの画面が戻るリンクを自前で書かないこと（文言に「へ戻る」「に戻る」を含む `<Link>`・`<a>`、文字列や JSX の文の先頭の「←」、画面ごとの `…-back`・`…__back` のクラス）は `tests/back-link.test.mjs` が確かめる。戻るリンクでない「ホームへ戻る」（`render-error.tsx`・`route-fallback.tsx`）と mail の「以前の結果の編集へ戻る」「生成前の手動編集へ戻る」は試験の許可リスト `NOT_BACK_LINKS` で対象外にし、許可リストの各項目が実際にあることも確かめる。AI結果の詳細と園の共有の詳細は、結果や共有を出せない状態（読込中・権限なし・見つからない・接続失敗、共有の解除後）でも見出しと共通の戻るリンクを出し、札には戻る操作を置かない。
- **押したときの縮み。** `node scripts/verify-app.mjs run button-press`。`not-found › リンク「ホームへ戻る」` の `transition` の transform が `0.12s cubic-bezier(0.23, 1, 0.32, 1)` であることを確かめる（このリンクは `.session-entry` の中にあり、縮みはナビと同じ以前からの規則で起きるので、押す確認には使わない）。マウスを押したまま（離す前に対象の外へ動かすので、ボタンの送信やリンクの移動は起きない）、`login › ボタン「ログイン」` と、ログイン後の `login › リンク「ホームへ進む」`（`.session-entry` の外の `primary-link`）が `:active` になり、`transform` が `matrix(0.97, 0, 0, 0.97, 0, 0)` になり、`transition` が同じ値であることを確かめる。reduced-motion の `login` と、無効な `home › ボタン「準備中」`（Chromium は無効なボタンにも `:active` を付ける）は、`:active` になっても2フレーム後に `none` のまま。「準備中」は属性を書き換えて `disabled` だけ・`aria-disabled="true"` だけの場合も確かめ、終わったら元に戻す。どれも離したあと `none` に戻ることを確かめ、押している間の画面を `step` に残す。
- **起動演出。** `node scripts/verify-app.mjs run launch-intro --viewport 402x874`。このシナリオだけ `initialSessionStorage` を空にして、起動演出を抑えない。ログイン前の `/` で確かめる。初回は A（`dialog`「minori をはじめる」、`data-kind=first`、`.launch-intro-host` が `inert` で後ろのリンクに `focus()` が届かない、フォーカスは演出の枠）で、読み込みから演出が出るまでの各フレームにホームの中身が演出なしで見えていない。60px を遅く引いて離すと `data-phase=resting` で transform が `none` に戻る。180px を速くスワイプすると `flying`（`launch-intro-leave`）を経て閉じ、localStorage が既読になる。同じ起動の再読み込みでは出ない。sessionStorage を消して再読み込みすると C（`data-kind=returning`、フォーカスは動かさない）が操作なしで閉じる（700〜2500ms）。表示から400ms後の C の「スキップ」は `fading`・`launch-intro-leave 0.2s` で閉じる。A の Escape、マーク（「はじめる」）と「スキップ」は押している間も背景が透明で縮まず、離すと閉じる。`emulateMedia({ reducedMotion: "reduce" })` の C は `launch-intro-leave 0.2s` で光の広がりが `display: none`、A は引いている間も飛ぶときもマークの transform が `none` のまま 0.2s で閉じる。`/login` で起動すると出ない。滑らかさ・触覚・スプラッシュからの切り替えは iOS 実機で本人が見る。
- **全画面の到達。** `node scripts/verify-app.mjs run screens-smoke`。機能マップのパラメータなしの全画面を直接開き、`document.title` が機能マップのタイトルと一致することを確かめ、画面ごとにスクリーンショットを残す。

## Gotchas

- `pnpm drive` はシナリオごとの新しいブラウザで起動演出が出ないよう、ブラウザの文脈に sessionStorage の初期値 `DEFAULT_INITIAL_SESSION_STORAGE`（`minori:launch-intro-session`）を入れてから開く（`scripts/verify-app.mjs` の `seedSessionStorage`）。シナリオは `export const initialSessionStorage = {...}` で初期値を差し替えられ、起動演出を確かめる `launch-intro` は空にする。手で `node scripts/verify-app.mjs` 以外のブラウザから `/` を開くと、初回は A が出てホームを覆う。
- `not-found` の機能マップ上のパスは `/*`。`screens-smoke`・`layout-reflow` は `:` か `*` を含むパスを「パラメータ付き」として開かないため、一致しないURLの確認は `unmatched-url` で行う。
- 園を seed しないと「所属している園がありません」になる。園の seed には `organization`・`member` に加えて `organization_states`・`membership_states` が必要で、`seed-user --garden` が全部入れる。
- 2つのナビは幅で出し分ける。`getByRole("navigation")` は表示中のものに絞る（`filter({ visible: true })`）。
- 全ページのスクリーンショットでは、サイドバーの背景が最初の画面の高さで切れ、モバイルの固定ナビが画像の途中に写る。固定要素の見た目は `step(名前, { fullPage: false })` で画面内だけを撮って確かめる。
- ログイン前の画面でもSession確認（`get-session`）は200 `signed_out` で、コンソールエラーは出ない（HIRANO-658）。401が出たら回帰として扱う。
- ヘッドレス Chromium の CDP タッチ（`Input.dispatchTouchEvent`、`Input.synthesizeTapGesture`）では `:active` が付かず、押したときの縮みを確かめられない。`button-press` はマウスで押す。タッチでの押し心地は実機で見る。
- 文字200%は、CDP の `Page.setFontSizes` でブラウザの既定の文字サイズを変えて作る。`html` の `font-size` を書き換えると `rem` の media query が切り替わらず、実際より悪く出る。OS の文字拡大や Safari の文字サイズの証跡にはしない。
