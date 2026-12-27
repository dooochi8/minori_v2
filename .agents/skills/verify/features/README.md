# minori_v2 検証レシピ

利用者から見た機能ごとに、実アプリでの到達方法・操作・成功の観測点をまとめる。アプリを動かす前に、この一覧と[起動・後片付けの手順](../references/runtime.md)を読む。

画面とUI要素の語彙は[機能マップ](../../../../docs/harness/feature-map.md)を正本とする。機能マップは `node scripts/feature-map.mjs --write` がコードから生成し、各レシピの front matter（`feature`、`screens`）も読み込む。全画面がいずれかのレシピに属することと、レシピが存在しない画面を参照しないことは `tests/feature-map.test.mjs` が検査する。

PR の受け入れ判定で回すシナリオは、変更したファイルから `node scripts/acceptance-plan.mjs` が選ぶ（[受け入れ判定](../references/acceptance.md)）。

## 前提

- `node scripts/verify-app.mjs launch` で起動し、`doctor` がすべて OK。ほかの人や別runのインスタンスは操作しない。
- ローカルD1/R2はrun専用の使い捨て。メール配送は `unavailable`、実Provider・実費・remote環境には接続しない。
- メール確認・招待の受け入れ・AI実行の成功は `launch --synthetic` で起動したrunで確かめる。確認メールと招待はrun専用のローカル受信箱（D1の `verify_app_outbox`）に書かれ、シナリオの `outbox(種類, 宛先)` で読む。入口は deploy と同じ Worker に受信箱を差し込んだもので、AI は `--ai-env` と同じ env に合成Providerの設定を入れて受け付ける。実行できるのは Worker の機能表（`WORKER_FEATURES`）の全機能で、画像は合成の Gemini 応答（白い PNG）を R2 に保存する。renraku は実行できない。外部への送信・実費は発生しない。
- 確認済みの利用者と園は `seed-user --verified --garden <園名> --role <owner|admin|member>` で作る。これは前提データで、登録やメール確認の証跡にしない。
- シナリオの中でも、`await seed({ verified, garden, role })` で利用者を、`await joinGarden(利用者, { garden, role })` でその利用者の別の園を作れる。run の既定の利用者（`account()` が返す人）には加えないので、ほかのシナリオに影響しない。同じ園に2人目を入れるときは `await addMember(利用者, 園, 役割)` を使う（園は `seed` の戻り値の `garden`）。運営画面の検証では `await grantOperator(利用者)` でその利用者を運営者表に入れる。規約の版が上がった後の画面は `await expireTermsConsent(利用者)` で、その利用者の規約・ポリシーの同意を取り下げた状態（Session は残す）にして確かめる。期限切れは `await expireSessions(利用者)` と `await expireInvitations(利用者, 園)` で時刻をずらして作る。どれも D1 への書き込みを待つため `await` が要る（`tests/drive-scenario-guards.test.mjs` が漏れを止める）。

## 操作の約束

- 要素はロールとアクセシブルな名前で指す（`getByRole`、`getByLabel`）。CSSや座標、DOMの位置に頼らない。
- 画面・要素を報告するときは `画面ID › 種類「名前」`（例 `login › ボタン「ログイン」`）で書く。
- 1つの操作ごとに `step()` で画面・URL・アクセシビリティツリーを残す。最終画面だけで成功としない。
- API の副作用（状態コード、Cookie）は画面と一緒に確かめる。

## 証跡と未対応の報告

- 証跡は `.artifacts/verify-app/<run>/evidence/<時刻>-<シナリオ>/` の `summary.md`、`result.json`、`NN.png`、`NN.aria.yml`。Git には入れない。
- 機能IDと使った入口を一緒に書く。到達できない入口は、試したコマンドと満たせない前提を書いて未対応と報告する。
- ある入口が未対応のとき、別の入口での成功をその入口の成功として報告しない。

## レシピの形

各ファイルは front matter（`feature`、`screens`）、H1、1段落の説明のあと、次の4つのH2をこの順に持つ。

1. `Sub-features` 機能IDと1行の説明。
2. `How to get to it (user POV)` 利用者の入口をすべて。
3. `Driving it with verify-app` `Preconditions:` から始め、操作・コマンド・観測できる結果を組にする。
4. `Gotchas` 検証を無駄にしたり無効にしたりする罠。

## 機能

- [認証](./auth.md) 登録、未確認の拒否、ログイン、ログアウト、メール確認、規約同意と撤回。
- [ホームとアプリの枠](./home-shell.md) ホーム、園の選択、AI Appカード、ナビゲーション。
- [園の管理と招待](./garden-admin.md) メンバー、招待の送信・再送・取消・受け入れ、データの書き出し。
- [AI App の入力画面](./ai-compose.md) Core 6 の入力・確認・編集。
- [AI結果](./ai-results.md) 履歴、絞り込み、詳細。
- [園の共有](./shared-artifacts.md) 共有物の一覧、公開範囲、詳細とコピー、作成者の解除。
- [設定と利用状況](./settings-usage.md) プロフィール、テーマ、ログアウト、当月の利用状況、会話の保持期間の変更。
- [運営画面](./ops-console.md) 運営者だけが見る園・ユーザーと所属・推定原価・エラー分類・監査ログ。運営者以外には404。
- [園の新設申請](./garden-application.md) 招待のない利用者の園の新設申請と、運営画面での承認・却下。
- [サポート](./support.md) ログインなしで開ける問い合わせ先のページと、ログイン・登録・設定からの導線。

## シナリオ

`node scripts/verify-app.mjs run <名前>` で実行する。本体は `../scenarios/<名前>.mjs`。

| 名前 | 機能 | 前提 | 確かめること |
|---|---|---|---|
| `auth-register-unverified` | auth | なし | 同意なしの登録を拒否、同意して登録202、未確認ログイン403、Session Cookie 0件 |
| `auth-register-signed-in` | auth | 確認済み | ログイン済みの `/register` で小見出し「ログイン中」と見出し「（お名前）さん」、登録フォーム0件、ログアウトは「ログイン画面」へ案内、「ホームへ進む」で home |
| `auth-consent` | auth | `--synthetic` | 同意チェックは未選択で始まる、同意して登録202、設定に同意2件、撤回でログアウトし Cookie 0件、再ログインで同意画面と `/api/v1` 403、同意後に200 |
| `auth-two-factor` | auth | なし（シナリオが確認済みの利用者を作る） | 設定のカード「2段階認証」で再認証して設定キーと回復コード10個、違うコードは拒否して入力欄が揺れ、形式の誤りでも揺れ直し、reduce では揺れない・正しいコードで有効、ログインはパスワードのあと6桁コードを求めて Session Cookie 0件、正しいコード・回復コードで `/` へ自動で移る、パスワードで無効にする |
| `home-signed-in` | home-shell | 確認済み・園あり | ログイン200、ホームの園名、区画「画像の準備」から image-prep へ移って戻る、ナビで設定へ |
| `home-favorites` | home-shell | 確認済み | カードの「お気に入り」で先頭にまとまり、準備中のAppもお気に入りにできてボタン「準備中」は押せないまま、キーボードの「前へ移動」で並べ替えてフォーカスが残る、保存の失敗で元の並びに戻して知らせフォーカスが残る、再読み込み後も並びを保つ、外すといつもの並びに戻り保存も空になる |
| `home-bento` | home-shell | なし（シナリオが園の owner と園のない利用者を作る） | お気に入りがないときは並びの先頭、お気に入りにすると1位が大きいカードになり、カードが新しい位置へ滑って止まる（フレームごとに `transform` を測り、動き始めから 400ms 以内）、お気に入りを読み込んだ再読み込みでは滑らない、reduced-motion を途中で切り替えても位置を動かさず戻すとまた滑る、準備中のカードは開けるカードと違う面と破線の輪郭で押せない、区画「最近のAI結果」（まだない・新しい順の3件・接続の失敗とやり直し・見られない園）とリンク「すべて見る」、お気に入りの保存の失敗・状態の確認失敗・園なしの見た目 |
| `back-link` | home-shell | なし（シナリオが園の owner を作る） | `mail`・`usage`・`image-prep`・`shared-form`・`run`・`shared-artifact` のライト・ダークで見出しの上に「← 〇〇へ戻る」が1つ、共通の部品・`--app-link` の色・同じ大きさ、文字の下端から次の要素まで 0.9rem±2px で画面間の差が1px以内、押せる範囲が高さ44px以上で次の要素にかぶらない、押すと戻り先（ホーム・設定・AI結果の一覧・園の共有）へ戻る |
| `home-compact-garden` | home-shell | なし（シナリオが園1つの利用者を作る） | 320px と 1280px のホームで、園は見出しも切替もない1行（高さが2行未満）で出て、最初の AI App のカード名が最初の画面に入る。320px では告知「生成の準備中のAppがあります」を外して測る（告知が出ている状態の圧縮は HIRANO-600）。320px の mail でも園は1行 |
| `launch-intro` | home-shell | なし（ログイン前の `/` で確かめる） | 初回の起動で A（演出の前にホームが見えるフレームがない、演出中は下の画面が inert、フォーカスは演出の枠）、60px の遅い引きは元に戻る、速い上スワイプで飛んで閉じて既読、同じ起動の再読み込みでは出ない、2回目の起動で C が操作なしで約1秒で閉じる（フォーカスは動かさない）、表示から400ms後の C の「スキップ」は 200ms のフェード、A の Escape・タップ・「スキップ」、押している間のマークと「スキップ」に全体の button の色と縮みが付かない、reduced-motion の C・A は光の広がりとマークの動きを止めて 200ms の切り替え、`/login` で起動したら出ない |
| `unmatched-url` | home-shell | 確認済み | 未ログイン・ログイン後の一致しないURLで「ページが見つかりません」と「ホームへ戻る」、`/ai/unlimited` は準備中、利用者の情報を出さない |
| `button-press` | home-shell | 確認済み | `login` のボタン「ログイン」と、ログイン済みで開いた `login` のリンク「ホームへ進む」（`primary-link`、`.session-entry` の外）を押している間だけ `scale(0.97)` になり離すと戻る。transform の動きはナビと同じ 100ms `cubic-bezier(0.23, 1, 0.32, 1)`（`not-found` の「ホームへ戻る」も同じ動き）。reduced-motion と無効なボタン（`home` の「準備中」を、`disabled` と `aria-disabled="true"` の両方・`disabled` だけ・`aria-disabled` だけにしたもの）は `:active` になっても縮まない |
| `card-press` | home-shell | `--synthetic`・なし（シナリオが園の owner を作る） | 1280px で `home` の App カードの「入力画面を開く」と、製作レシピを1件作った `runs` の AI 結果の行にマウスを乗せると、カード・行が `translateY(-2px)` で浮いて影が深くなり、押している間はカードが `scale(0.97)`、行が `scale(0.985)` になる。外で離すと移動せず `none` に戻る。カードのお気に入りのボタンに乗せてもカードは浮かない。reduced-motion では浮かず縮まない（`:hover`・`:active` が付いたことを先に確かめる）。行の規則は園の共有一覧の行にも効く |
| `shell-navigation-pill` | home-shell | なし（シナリオが園の owner を作る） | 320px のタブバーが端から浮いた全丸で各項目 44px 以上、ナビで移るとピルが元の項目から motion の `transform`（WAAPI、200ms ease-out）で滑って止まり（フレームごとに測る）、戻るでは滑らず、reduced-motion は位置を動かさず透明度だけ、フォーカスの輪郭、ナビの幾何（項目の隙間・アイコンの線・輪郭の収まり・上部バーの高さ・中心線と左右の端。詳細は home-shell.md）、1280px のナビが上中央、園を選べているときは上部に園の札がなく、取得失敗のときだけナビの下に札が出る、mail の確認ダイアログが角丸 28px と `--color-scrim` の背景 |
| `usage-empty` | settings-usage | 確認済み（シナリオが記録のない園の owner を作る） | 設定から利用状況へ進み、APIは200で記録なし、「この園では今月まだ AI App が使われていません」と説明を出し、クレジットの見出しや金額の欄を出さない、「AI App を選ぶ」でホームへ進む |
| `usage-recorded` | settings-usage | `--synthetic`・確認済み・園の owner | mail で1回生成してから利用状況を開き、APIで mail の原価が精算され合計が1円未満であることを確かめ、クレジットと原価の両方にホームと同じ「メール返信」を出す、`generation_credit` などの内部名と「単位:」を出さない、合成Providerの原価は「1 円未満」で小数の円を出さない、各カードに残りの輪と「残り N%」を出し、輪の図は aria-hidden、強制カラーでも弧と下地を見分けられ、reduced-motion で読み込み直すと輪が動かない、ライトとダークの画面を残す |
| `usage-staff-names` | settings-usage | `--synthetic`（シナリオが園の owner と member を作る） | member が mail で1回生成してから owner が利用状況を開き、member の行に名前「検証 利用職員」を出し、内部の利用者IDと「ユーザーID」を出さない |
| `usage-consent-required` | settings-usage | なし（シナリオが園の owner を作る） | 利用状況を開いたあと、規約・ポリシーの同意を版の更新と同じ状態（有効な同意なし、Session は残る）にして「最新の記録を取得」を押すと、API は 403 `CONSENT_REQUIRED`、画面は「権限がありません」ではなく同意の画面になり、同意すると同じ利用状況を200で読み直す |
| `screens-smoke` | 全画面 | 確認済み・園あり | パラメータなしの全画面のタイトルが機能マップと一致 |
| `layout-reflow` | 全画面 | 確認済み・園あり | パラメータなしの全画面が、320px（文字100%）、1280px・640px・320px（文字200%）で横にはみ出さない。文字の大きさはブラウザの既定の文字サイズ（CDP `Page.setFontSizes`）で変える |
| `safe-area` | ログイン前の4画面・home・settings・mail | 確認済み・園あり | CDP `Emulation.setSafeAreaInsetsOverride` で iPhone 17 Pro の縦（402×874、上 62px・下 34px）と横（874×402、左右 62px・下 21px）をかけ、リンク・ボタン・入力・見出し・本文・画像が上と左右のセーフエリアに、固定表示（下部ナビ）が下のセーフエリアに入らない。「本文へ移動」はフォーカス前は画面の外、フォーカス後は上のセーフエリアの下に出る。mail で入力したままナビ「ホーム」を押した確認ダイアログも四方のセーフエリアの内側に出る。境界は 0.5px まで許す |
| `tap-targets` | ログイン前の register・login・legal・get-session 503 の home、home・settings・register（ログイン後）・youroku | 確認済み・園あり | 幅 320・390・1280px で、`elementFromPoint` を中心から上下左右へ1pxずつ動かして当たり判定の広さを測る。ロゴ・同意の文書リンク・同意と引き継ぎのチェック・テーマのラジオ・「ログイン画面を開く」は 44px 以上、段落内のリンク（`p` の中のクラスなしの `a` と `.text-link`）は 24px 以上。ページ全体で、`::after` で広げた当たり判定と段落内のリンクの箱がほかの操作要素の箱に重ならず（固定表示の要素は除く）、横にはみ出さない |
| `heading-line-break` | 全画面 | 確認済み・園あり | ログイン前の画面（ログイン・登録・メール確認・利用規約・プライバシーポリシー・一致しないURL）、パラメータなしの全画面、`/ai/unlimited` の h1・h2・h3 を幅 1280px・768px・320px で開き、そのままと `word-break: auto-phrase` なしの2通りで、1文字だけの行と行頭禁則（「ー」・小書きかな・句読点・閉じ括弧）がない。同意画面と招待の見出しは対象外 |
| `heading-phrase-breaks` | 大きな見出しのある画面 | 確認済み・園あり | 大きな見出し（login・register・verify-email・legal・home・AI App の入力画面・image-prep・shared-form）が、幅 1280・768・320px で `PhraseText` の文節の区切りだけで折れる。iOS と同じ条件にするため `word-break: auto-phrase` を外して測る。legal は見出しが文書名と同じことも確かめる |
| `theme-signed-out` | auth | 確認済み | OS ダーク・テーマ system でログイン前の4画面とログイン後のホームが同じ暗い配色、設定の「ライト」「ダーク」がその場と OS と逆のログイン前画面に効く |
| `auth-invitation-session-check` | auth | なし | `get-session` を 503・403 `CONSENT_REQUIRED` にして招待リンクを開くと見出し「ログイン状態を確認できません」・同意画面で、未ログイン向けの招待案内は 0 件。未ログインでは見出し「園への招待があります」とリンク「ログイン」 |
| `maintenance-screen` | auth | 確認済み | `page.route` で `/api/health` 以外の API を `docs/recovery.md`「止める・戻す」と同じ 503（`minori-maintenance: closed`）にすると、320・1280px のホームの再読み込みと `/login`・`/register` でメンテナンスの画面、止めたままの「もう一度確認する」は画面のまま、戻して押すとログインしたままホームへ戻る |
| `session-entry-actions` | auth | なし | 未ログインの `/invitation/<ID>`（Token なし）と `/` を幅 390・320・1280px で開き、リンク「ログイン」と「アカウントを作成」が同じ高さで、同じ行に並ぶときは上端も揃う |
| `entry-brand-panel` | auth | なし（起動演出も確かめる） | ライト・ダークと幅 320・1280px の `/login`・`/register` で、リンク「minori」がマークの画像（`/brand/minori-mark.webp`）で読み込まれ、説明側の面に背景色があり `::before` の飾りがなく、面の文字のコントラストが 4.5 以上、読み上げはリンク名 minori だけ（画像の alt は空）。未ログインのホーム・`/verify-email`・招待・`/legal/terms`・404 も同じマーク。起動演出の背景色とマークが、Escape で閉じたあとのホームと同じ |
| `auth-signed-out-quiet` | auth | なし（シナリオが確認済みの利用者を作る） | 未ログインで `/login`・`/register`・`/verify-email`・`/legal/terms`・`/`・`/ai/mail`・`/settings` を開くたびに `get-session` が 200 `signed_out` で、コンソールエラーと 400 以上の応答が通して 0 件、ログイン後は `authenticated`、ログアウト後のホームも 0 件 |
| `auth-session-lifecycle` | auth | なし（シナリオが園の owner を作る） | `/settings` の再読み込みと同じブラウザの新しいタブでログインしたまま（`get-session` は `authenticated`）。Session の作成と最終利用を30日より前にずらして再読み込みすると、画面が受ける `get-session` は 401 で Session Cookie を消し、`/settings`・`/`・`/ai/mail`・`/members` はログインの案内だけで園の名前を出さない。ログアウトの前の Session Cookie を戻しても、でたらめな値の Cookie でも `signed_out` |
| `auth-verify-email` | auth | `--synthetic` | 登録202、受信箱の確認リンクで確認200、確認だけでは Cookie なし、再利用は拒否、確認後ログイン200 |
| `garden-invitation-manage` | garden-admin | `--synthetic`、確認済み owner・園あり | 送信直後の再送は拒否、取消の確認ダイアログの中止と確定、間隔後の再送で新しいリンク、古いリンクは拒否・新しいリンクで受け入れ、member には管理画面を見せない（約80秒） |
| `garden-invitation-refusals` | garden-admin | `--synthetic`（シナリオが owner・admin・招待先を作る） | 招待の期限を過ぎた状態にすると招待履歴が「期限切れ」で、招待先本人が受け入れると 409「この招待の期限が切れています。」。別のメールの利用者が受け入れると 403「招待先と異なるアカウントです」。どちらもホームに招待元の園が出ない。受け入れた後に同じリンクで受け入れ直すと 409「この園にはすでに参加しています。」。admin は新しい宛先へ招待を送れて、参加済みのメールアドレスへの招待は 409「このメールアドレスはすでに所属しています。」で招待履歴も増えない |
| `garden-owner-transfer` | garden-admin | `--synthetic`（シナリオが owner と園を作る） | 最後の owner の降格・退会は画面で理由つきで止まりAPIも403、招待した職員を owner に昇格（確認ダイアログの中止と確定）、自分を admin に降格して一覧と所属する園を読み込み直す、admin には owner の選択肢を出さない、移譲先が最後の owner として止まる |
| `management-hidamari` | garden-admin | `--synthetic`（シナリオが owner・member・運営者を作る） | 管理・利用状況・新設申請・設定・運営を幅 1280・320 で撮り、5画面のカードが `--radius-card`・枠線なし・影ありか、招待した行だけが 100〜250ms で入って光り終わると印が外れるか、reduce では新しい行が動かず光るだけで前の行は光らないか、表示テーマのつまみが 150ms で滑り reduce では滑らないか |
| `garden-invitation-accept` | garden-admin | `--synthetic`、確認済み owner・園あり | 招待201と「配送済み」、owner のログアウト、招待先の登録と確認、招待リンクで受け入れ、ホームに招待元の園 |
| `ai-mail-generate` | ai-compose | `--synthetic`、確認済み・園あり | 確認して生成、受付202、合成Providerの件名を表示、下書きエディタがエラーなしで開く、「園内に共有」の確認欄と詳細の結果本文が件名・本文の見出しつきでJSONや内部IDを出さない（共有は解除して終える）、AI結果の一覧 |
| `ai-mail-generate-error` | ai-compose | `--synthetic`、確認済み・園あり | 生成のPOSTへの400、生成の処理が失敗した run、生成APIの500を差し込む。どれも通知が画面内に出て通知へフォーカスが移る、受付されなかったときは閲覧の失敗と別の見出しで入力を保ったまま生成・再生成でき、処理の失敗は再生成でき、受付不明は「同じ内容で受付を確認」だけを画面内に出して生成ボタンを止める、生成のPOSTは各1回 |
| `ai-text-generate-rejected` | ai-compose | `--synthetic`、専用の園を作る | 劇・製作レシピ・要録で、生成と再生成のPOSTへ400を差し込む。「生成の依頼は受け付けられませんでした」が閲覧の失敗と別の見出しで画面内に出て通知へフォーカスが移り、入力を保ったまま生成・再生成ボタンが押せる。再生成の拒否では前の結果（runId）のまま。生成のPOSTは各画面3回 |
| `ai-mail-order` | ai-compose | 確認済み・園あり（`--synthetic` なら生成ありも） | 手動の編集欄は最初は閉じていて「件名と本文を自分で書く」がある、確認のすぐ下に「返信文面の生成」、生成なしの run では準備中の説明と押せない生成ボタン・開いた手動の編集欄が生成の下に出て、内容がある間は閉じられない、`--synthetic` では生成の下に「生成した返信文面」とその下に下書きの編集が並ぶ |
| `ai-seisaku-regenerate` | ai-compose | `--synthetic`、確認済み・園あり | 生成前のタイトルを下書きへ引き継ぐ、合成Providerの原文、下書きのタイトルを編集して自動保存、再生成で新しい run の下書きに編集を引き継ぐ、「園内に共有」の確認欄と最新の run の結果本文を9項目の見出しで表示しJSONや内部IDを出さない（共有は解除して終える） |
| `ai-youroku-regenerate` | ai-compose | `--synthetic`、確認済み・園あり | 引き継ぎを選んだ生成で生成前の文案を下書きへ、合成Providerの元AI出力、編集して自動保存、引き継いだ再生成で編集を保持、引き継がない再生成で生成した文案、「園内に共有」の確認欄と最新の run の結果本文を3項目の見出しで表示しJSONや内部IDを出さない（共有は解除して終える） |
| `ai-geki-generate` | ai-compose | `--synthetic`、確認済み・園あり | 学年・人数6・長さ・テーマを確認して生成、受付202、題名・配役一覧（3役）・2つの場面を項目ごとに表示し配役の注意なし、題名の編集と「役を足す」で役を足すと人数の不一致と出番のない役の注意、ナビ「ホーム」で破棄の確認と「編集を続ける」で編集が残る、再生成で新しい run の下書きに置き換わる |
| `app-store-screenshots` | ai-compose | `--synthetic`（または `--ai-env`）、確認済み・園あり、例示用のメールアドレス | ホーム・メール返信の下書き・ぬりえ・劇の台本・AI結果・園の共有を、画面に見えている範囲で6枚撮る。各写真の前に画面の文字と入力欄に例示用でないメールアドレスがないことを確かめる。共有は解除して終える。`pnpm store:screenshots` が `--device iphone-6.9`・`ipad-13` で回して App Store の画面写真にする |
| `ai-image-generate` | ai-compose | `--synthetic`（または nurie・illust を合成Providerで公開した `--ai-env`）、確認済み・園あり | nurie・illust とも入力→確認で生成ボタンが押せる、受付202、保存した画像を 1024×1024 で表示、「PNGをダウンロード」で PNG を保存してボタンの矢印がチェックに変わり（`.download-mark[data-saved]`）約2秒で戻る、再生成後にダウンロードを 500 にすると矢印のまま、再生成は元の Run を親にした別の Run、`runs` に4件、`run` で画像を表示 |
| `ai-image-pending-notice` | ai-compose | 確認済み・園あり（`--synthetic` でも可。機能一覧の応答をシナリオが差し替える） | 幅 320・1280px の nurie・illust で、その機能を未公開にした応答では「〇〇はまだ生成できません。」、`/api/v1/features` を 500 にした応答では「生成できるか確認できません。」が入力見出しより上に出て、最初の入力欄が最初の画面に入り、生成ボタン「〇〇を生成（準備中）」は押せない。「利用状態を再確認」を押すと同じ案内が残り、フォーカスがボタンに残る |
| `ai-mail-source-import` | ai-compose | `--synthetic`、確認済み・園あり | 生成した下書きの件名を編集して自動保存、`run` の「この結果を編集する」で mail に確認済みの元出力（下書きはまだ開かない、ナビ「AI結果」が選択中）、「← AI結果の詳細へ戻る」で元の `run` に戻る、「件名と本文の下書きを開く」で保存した編集のままの下書き（ナビ「ホーム」、「← ホームへ戻る」） |
| `ai-compose-saved-leave` | ai-compose | `--synthetic`（シナリオが自分の園と owner を作り、ほかのシナリオの履歴に run を混ぜない） | mail・seisaku・youroku で生成して「下書きを保存しました。」の後、材料を書き換えるとナビ「ホーム」で「入力内容を破棄しますか？」（「編集を続ける」で残る）と再読み込みの `beforeunload` が出る、材料を生成時に戻すと再読み込みで `beforeunload` が出ず同じ run を開く。材料を残したまま保存済みの下書きからナビ「ホーム」で確認なしにホームへ移る。mail で生成前の手書きを「新しい生成結果を使う」で、youroku で生成前の文案を「現在の3欄を次の生成に引き継ぐ」を外して引き継がなかったときは、保存後も再読み込みで `beforeunload` が出る。mail で手書きを「編集を引き継いで生成」したときは保存後に確認が出ず、その下書きの件名を書き換えて保存すると出る。離脱の確認のほかのダイアログは出ない |
| `ai-mail-leave-history` | ai-compose | なし（シナリオが園の owner を作る） | ホームのカードから mail を開いて入力し、ブラウザの戻るで「入力内容を破棄しますか？」（最初のフォーカスは「編集を続ける」）。Escape で閉じると mail に入力ごと残り、フォーカスは body に落ちない。「破棄して移動」でホームへ戻り、進むと mail の入力は空。入力してブラウザの進むでも確認が出て「編集を続ける」で残る。hash だけを変えて戻っても入力は残り、続くナビ「ホーム」で確認ダイアログが1つだけ出る（hash の移動では開いていない）。ブラウザ標準の確認（`beforeunload`）は出ない |
| `shared-form-choices` | ai-compose | なし（開発ビルドの画面なので `pnpm drive` の dev サーバで開く） | 幅 1280・320px で `/ai/shared-form` の合成結果の選択肢4つと、下書き後の「共有する範囲」の選択肢2つが、それぞれ1行で枠に収まり（画面も横にはみ出さない）、押せる高さが44px以上 |
| `ai-compose-return` | ai-compose | 確認済み | 5つの入力画面でナビ「ホーム」が選択中、「← AI結果へ戻る」はなく、「← ホームへ戻る」でホームに戻る |
| `ai-compose-first-field` | ai-compose | 確認済み・園あり | 5つの入力画面の見出しの下に、閉じた折りたたみの注意書きが1つ、幅 320×640 で園カードの高さを除くと最初の入力欄の上端がモバイルナビより上、mail の注意書きの要点を押すと詳細が開く |
| `disabled-buttons` | ai-compose | 確認済み・園あり（`--synthetic` でも可） | ライトとダークで、`mail` の生成ボタン（生成なしの run では確認後の「返信文面を生成（準備中）」、`--synthetic` では確認前の「返信文面を生成」）と画像を選ぶ前の `image-prep` の「この園へアップロード」「選択を解除」、唯一の owner の `members` の「退会」、`home` の「準備中」（あれば）が、不透明な灰色の面と破線の輪郭で、押せる主ボタンと違う色、文字と面が4.5:1以上。ライトでは、押せる部品ボタン `mail` の「確認へ進む」は押している間 `scale(0.97)` になり、無効な `mail` の生成ボタンと `members` の「退会」は押しても縮まない |
| `image-prep-camera-photo` | ai-compose | 確認済み・園あり（アップロードの受け口と R2 はシナリオが合成する） | スマホ幅で `image-prep` の選択が JPEG と PNG を受ける。4032×3024・向き「右に90度」・位置情報入りの JPEG を選ぶと PNG 1536×2048px に変わり、送った PNG はシナリオが手元で呼ぶサーバーの検査関数（`validatePng`）を通り、chunk は IHDR・IDAT・IEND だけ、EXIF・機種名・緯度がなく、四隅の色で向きが正しい。HEIC と壊れた JPEG は理由を表示してアップロードできない。sRGB chunk 入りの 1170×2532 の PNG は 946×2048px に作り直す。CPU を20倍遅くして、変換中の「処理を中止して選択を解除」で選択なしに戻ること、変換中に選び直すと後の画像だけが出ることも確かめる |
| `form-button-size` | ai-compose | 確認済み・園あり | 幅 1280・320px で、5つの入力画面の「確認へ進む」と生成ボタン、`mail` の「確認して続ける」、`shared-form` の「確認へ進む」「確認して続ける」が高さ48px以上（幅1280では208px以上、幅320では横幅いっぱい。値は `:root` の変数から読む）、副ボタン（`mail`「入力に戻る」「件名と本文を自分で書く」、`shared-form`「新しく作成」）は高さ44px以上の文字幅で主ボタンの最小幅まで広がらない |
| `staff-navigation` | home-shell | なし（シナリオが同じ園の owner・admin・member を作る） | member のナビに「園の管理」がなく、設定に「利用状況を確認する」と「会話の保持期間」がない、admin はナビ「園の管理」と利用状況があり保持期間はない、owner は3つともある |
| `garden-switch-leave` | home-shell | なし（シナリオが2つの園に所属する利用者を作る） | 「利用する園を選択」で園を切り替え、画面を移っても選んだ園のまま、member の園では管理画面を見せない、入力中の園の切替とナビ移動で確認ダイアログ、「編集を続ける」で入力と園はそのまま、破棄すると切り替わる・移動する |
| `ai-mail-regenerate` | ai-compose | `--synthetic`、確認済み・園あり | 下書きの件名を編集して自動保存、「編集を引き継いで生成」で新しい run に編集を引き継ぐ、「1つ目の結果の編集へ戻る」で保存済み下書き（戻る表示は番号だけで内部の結果IDを出さない）、「新しい生成結果を使う」で生成した件名 |
| `ai-runs-filter` | ai-results | `--synthetic`、確認済み・園あり | メールを1件生成、`runs` の条件なしの問い合わせは `limit` だけ、AI App の丸「製作レシピ」（radio）でサーバーへ `feature` を送り0件の表示、「メール返信」と今日の開始日で実行が並ぶ、明日の開始日で0件、開始日が終了日より後なら問い合わせずに「期間を確認してください」、「絞り込みを解除」で条件なしに戻る |
| `runs-feature-carousel` | ai-results | `--synthetic`（シナリオが園の owner を作る） | メールを1件生成。幅320・iPhone 縦（セーフエリア上62px）・1000・1280で、上端ではカードが並び（1000以上は全部収まる）、スクロールで縮んで丸の列が上端に固定される。丸は44px以上で上に重なる要素がなく、背景は透けない。固定した丸へのフォーカスでページは動かず、丸「メール返信」で `feature=mail` を送り、列の裏のボタンへフォーカスすると列の下へ出る。ダークモードの固定した列を撮る。reduced-motion では最初から丸の列で、スクロールしても形が変わらない |
| `runs-list-motion` | ai-results | `--synthetic`（シナリオが園の owner を作る） | メールを3件生成。履歴の `limit` を2に書き換え、「さらに読み込む」で増えた行だけが下から現れ、ピン留めで並べ替えても動きをやり直さない。AI App・処理状態の切り替え後の一覧は 150ms の `motion-fade`。生成中のチップは背景だけが点滅する（応答の状態を置き換え）。reduced-motion では増えた行は位置を動かさない |
| `ai-runs-identify` | ai-results | `--synthetic`（シナリオが同じ園の実行者と同僚を作る） | 製作レシピを違う入力で2回生成、`runs` の2行が「素材 / 対象年齢 / 季節」の見出しで1件ずつ選べる、`run` に「更新日時」と選んだ行の「入力内容」、リンク「下書きの編集・共有へ進む」で `seisaku` のその結果の下書きと「版を保存」「園内に共有」「管理者に共有」、同僚の一覧 API は0件・詳細 API は403か404で、応答に実行者の入力が含まれない |
| `ai-runs-organize` | ai-results | `--synthetic`、確認済み・園あり | メールを2件生成、空白だけのタイトルは送らずに「タイトルは1〜80文字で入力してください。」、前後の空白を除いたタイトルを保存、2件目の「ピン留め」で先頭に移り印が付く、「ピン留めを外す」で元の順、「アーカイブ」で通常の一覧から消え、表示する履歴「アーカイブ」（`archived=true`）に並ぶ、「アーカイブから戻す」でアーカイブの一覧から消え、通常の履歴に戻すと元の位置 |
| `ai-run-feedback` | ai-results | `--synthetic`（シナリオが確認済みの owner と園を作る） | メールを2件生成し、詳細の区域「この結果の評価」で「役に立った」は `{ run_id, rating: 1 }` だけを送り本文の提供を求めない、「よくなかった」は評価だけを送ってから「改善のために本文を提供しますか（任意）」と区域「提供する本文」を見せる、「この本文を提供する」でその結果の写しだけが `feedback_submissions` に残り、開き直しても提供中と表示され、「提供を取り消す」で写しが消えて評価は残る |
| `ai-run-detail-recovery` | ai-results | なし（シナリオが利用者と園を作る） | 園の指定なしの `run` は所属1園ならその園で問い合わせ（存在しない結果は404で「AI結果が見つかりません」、再取得ボタンなし）、所属していない園の指定で「この園のAI結果は表示できません」、所属2園で「どの園のAI結果か分かりません」、どの状態でも見出し「AI結果の詳細」と「← AI結果の一覧へ戻る」で `runs` に戻る |
| `shared-artifacts-visibility` | shared-artifacts | `--synthetic`（シナリオが同じ園の owner と member を作る） | owner の「管理者に共有」と member の「園内に共有」、member の一覧にはサーバーが園全員の1件だけを返す、owner には2件、詳細は件名・本文の見出しでJSONや内部ID・AI結果へのリンクを出さない、「件名をコピー」、owner は他人の共有を解除できない、member の解除後も見出し「共有された成果物」と「← 園の共有へ戻る」が出て `shared` に戻れ、両者の一覧から消える |
| `account-deletion` | settings-usage | なし（シナリオが同じ園の owner と member を作る） | ただ一人の owner は「削除を依頼してログアウト」で「ほかに園長（管理者）がいない園があるため削除できません。」とログインしたまま、member は依頼で全端末からログアウトして期限を表示、`/api/v1/features` は401、ログインし直すと「アカウントの削除の手続き中です」と「削除を取り消す」だけを出し通常の API は401、取り消すとホームへ戻り200 |
| `retention-change` | settings-usage | `--synthetic`（シナリオが同じ園の owner と member を作る） | owner が「会話の保持期間」で30日を選び「影響を確認する」→「この内容で変更を予約」で予約中の表示（現在は365日のまま）、member の設定には変更欄がなく `PATCH` は403、owner の「予約を取り消す」で取消 |
| `data-export` | garden-admin | なし（シナリオが同じ園の owner・admin・member を作る） | member が `runs` の「自分の履歴を書き出す」で Markdown を保存（ファイル名と見出し）してボタンの矢印がチェックに変わり約2秒で戻る、`POST /api/v1/exports` を 503 にすると矢印のまま「書き出せませんでした」、owner が `members` の「園の管理データを書き出す」で JSON を保存（園名とメンバー3人）、admin には書き出しの欄がなく `POST /api/v1/exports` は403 |
| `ops-overview` | ops-console | なし（シナリオが owner と運営者を作り、運営者は `grantOperator` で運営者表に入れる） | 未ログインと owner の `/ops` は「ページが見つかりません」で `GET /api/v1/ops/overview` は404、運営者は区域「園」「ユーザーと所属」・見出し「エラー分類」・区域「監査ログ」を見られ、「最新の情報を取得」で前回の閲覧の `ops.overview.view` が1行増える |
| `ops-feature-suspensions` | ops-console | なし（シナリオが園の owner と運営者を作り、運営者は `grantOperator` で運営者表に入れる） | 理由が空の「この園で止める」は理由を求める、「メール返信」を理由つきで止めると園の行に停止中・理由・「使えるように戻す」が出て監査ログに `ops.organization_feature.suspend`、owner のホームでメール返信の札とボタンが「一時停止中」で入力画面へのリンクがなく、`/ai/mail` の生成ボタン「返信文面を生成（一時停止中）」は押せず止めていると出る、運営者が戻すとホームのリンクが戻る |
| `ops-quota-grants` | ops-console | `launch --synthetic`（シナリオが園の owner と運営者を作り、運営者は `grantOperator` で運営者表に入れる） | owner のメール返信の生成で利用枠が記録され、空の「一時追加枠を付ける」は入力を求め、月20回を付けると園の行に「職員1人あたり月に20回追加」と監査ログに `ops.organization_quota_grant.create` と理由が出て、owner の `/usage` の利用枠が20増え、「取り消す」で元の利用枠に戻る |
| `garden-application` | garden-application | なし（シナリオが申請者と運営者を作り、運営者は `grantOperator` で運営者表に入れる） | 園のない申請者のホームに申請への導線、空で送ると園名の案内、申請後は「審査中」でフォームが消え、運営者が `/ops` の区域「園の新設申請」で「承認して園を作る」と承認済みになり、申請者のホームに作られた園が出る |
| `ai-draft-editor-layout` | ai-compose | `--synthetic`（シナリオが自分の園の owner を作り、ほかのシナリオの履歴に生成を残さない） | mail・seisaku・youroku で生成した後、版の表示が「下書き 改訂 N・保存した版 N/20」で英語の revision を含まず、幅 1280・390・320px で「下書きの編集と保存」の左右と左の余白、見出し「下書き」の大きさが同じ画面の生成カード（「返信文面の生成」など）と揃い、各欄の「〇〇をコピー」と入力欄が6px以上離れ、操作ボタン（「版を保存」「コピー」「園内に共有」「管理者に共有」）同士はほかのカードのボタン列と同じ12px、件名・タイトル・時間の欄は短い値で高さ64px以下（1行）、長い値（改行入り）では欄が伸びて隠れない |
| `ai-mail-privacy-hints` | ai-compose | 確認済み・園あり（`--synthetic` でも可） | 名前・電話番号・メールアドレスらしい入力で「確認へ進む」と、個人情報の確認に種類ごとの案内が伏せ字つきで出て（元の文字は見えない）、「確認して続ける」は押せる、確認の表示まで API への送信がない。日付・時刻・金額・年齢だけの入力では案内を出さず、今までの文言だけ |
| `ai-compose-privacy-hints` | ai-compose | 確認済み・園あり（`--synthetic` でも可） | 劇・製作レシピ・要録・ぬりえ・イラストで、個人情報を含まない入力では「確認へ進む」の後に案内を出さず、名前・電話番号・メールアドレス・郵便番号・住所らしい入力では個人情報の確認に種類ごとの案内が伏せ字つきで出て（元の文字は見えない）、「確認して続ける」は押せて説明に案内が結び付く。確認して続けるまで API への送信がない |
| `ai-external-consent` | ai-compose | なし（シナリオが外部AI送信を許可していない owner と園を作る） | 6画面で区画「外部のAI事業者へ送る許可」（Google・Anthropic）と免責が出て入力欄は出ず、AI受付の POST は0件。「許可してAIを使う」で同意 API 201、入力欄と免責が出る。`/settings` で許可を取り消すとログインは続き、再び許可を求める。`/legal/privacy` に同じ送り先の説明 |
| `compose-motion` | ai-compose | `--synthetic`（シナリオが自分の園の owner を作る） | mail で、伏せ字ヒントが `motion-drop` で軽く下りる、生成待ちの結果欄の先頭に「下書きを作っています」と経過秒が出て、文字の上を `motion-shimmer` の光が流れ、秒が0から進む（受付は手で止めて確かめてから流す。秒は読み上げに流さない）、下書きの段落が 60ms ずつ順に現れ（あとから出る通知は遅らせない）、コピーで「コピーしました」とチェックが2画で 200ms に描かれる（ボタンの幅・読み上げの名前・通知の数は変わらない）、離脱確認を「編集を続ける」で閉じると沈んで消え、背景が 150ms で薄れ、押してから 400ms 以内に閉じる。reduced-motion ではヒントが位置を動かさず、離脱確認は沈まずに閉じる |
| `generation-progress` | ai-compose | `--synthetic`（シナリオが自分の園の owner を作る） | 劇・製作レシピ・要録・ぬりえ・イラストで受付を手で止め、結果欄の先頭に「下書きを作っています」（画像は「画像を作っています」）と経過秒が出て1秒に進み、文字の上を `motion-shimmer` の光が流れ、結果が出たら消える。イラストは reduced-motion で回し、光がなく文字と秒が進む（mail は `compose-motion`） |
| `generation-done-mark` | ai-compose | `--synthetic`（シナリオが自分の園の owner を作る） | 6つの作成画面で生成が成功すると、結果の見出し（mail「生成した返信文面」、劇・製作レシピ「生成結果」、要録「元AI出力」、ぬりえ・イラスト「保存した〜」）の最後の文字のすぐ右に、読み上げない小さなチェック（`.generation-done-mark`）が1つ出て線を `motion-draw` で描く。製作レシピとイラストは reduced-motion で回し、動きなし（`animation-name: none`）で出る。劇は再生成で前のチェックが消えて新しい結果に出直し、ブラウザの戻る（「破棄して移動」）で前の結果に出ないこと、劇とぬりえは再読み込みした保存済みの結果にチェックが出ないこと、mail は実行が失敗、ぬりえはキャンセルで終わったときに出ないことを確かめる |
| `motion-entrance` | home-shell | `--synthetic`（シナリオが園の owner を作る） | `apps/client/app/motion.css` の動きを確かめる。期待する時間は `--motion-*` のトークンから読む。ログイン後のホームの本文（role main、class `.app-main`）は `--motion-fast` の `motion-fade`（透明度だけ）。mail で生成した下書きの欄は `--motion-slow` の `motion-rise`。入力中にナビ「AI結果」で出る確認ダイアログは `--motion-base` の `motion-lift`、背景（`::backdrop`）は `motion-fade`。runs の一覧（list「AI実行履歴」）は `--motion-base` の `motion-rise` で、行には別の動きがない。2件のうち2行目をピン留めして先頭へ移しても、一覧と行の CSS animation が走らない。CDP の `Animation.setPlaybackRate` で遅くし、動きの 10% で止めた画面を `step` に残す。reduced-motion では一覧・確認ダイアログ・背景が `motion-fade` になる |
| `support-entry` | support | 確認済み（suite は自動で作る） | 未ログインのスマホ幅・PC幅で `/support` が開き、区画の見出し4つ、問い合わせ先と `mailto:`（ASCII に符号化、`+` なし、件名・園名・端末・いつ何をしたか・表示されたメッセージ・子どもの個人情報の注意）、返答の目安（2営業日以内、即時の対応は約束しない）、規約・ポリシー・設定へのリンクが出て横にはみ出さない。未ログインの `/support` はログイン状態の確認を呼ばない。`/login`・`/register` のリンク「サポート」、ログイン後の設定のリンク「サポートを開く」から届き、サポートのリンク「設定」でアカウントの削除に届く。コンソールエラーと 400 以上の応答は0件 |
