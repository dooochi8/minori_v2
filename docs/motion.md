# 画面の動きの一覧

アプリの画面にある動きを、画面・操作・時間・イージング・`prefers-reduced-motion: reduce` のときの扱いで並べる。`tests/motion-inventory.test.mjs` が、この表と `apps/client/app/` の CSS・JS を照合する。表にない動きを足したとき、表の行が実装から消えたとき、時間やイージングが食い違ったときに落ちる。

## 決まり

- 時間とイージングは `apps/client/app/motion.css` のトークンで書く。JS（motion/react）は `apps/client/app/motion-tokens.ts` の同じ値を使う。
- 操作に応える動きは 100〜250ms（`--motion-fast` 100ms、`--motion-toggle`・`--motion-close` 150ms、`--motion-base` 200ms、`--motion-slow` 250ms）、減速の `--ease-out`。押した・開いた手応えを弾ませる時だけ `--ease-spring`（行き過ぎて戻る。弾みが見えるよう時間は `--motion-slow`）。待ち時間を表す動きだけ `--motion-shimmer`（1.4秒）と `--ease-in-out`。
- 動かすのは位置・大きさ・透明度だけ。押した手応えと色の変化は `--motion-fast`。
- reduce のとき、位置や大きさが動くものは止めるか透明度だけの動きに替える。色・透明度の変化は残してよい。reduce では全体の遷移も `transition-duration: 0s` にしている（`styles.css`）。
- 毎回キーボードで繰り返す操作（入力、タブ移動、ナビの切り替え）には、位置の動きを付けない。

## 画面のつなぎ（View Transitions）

`ScreenLink`（`apps/client/app/screen-transition.tsx`）だけが遷移を作る。View Transitions API のない端末は遷移を作らず、すぐ切り替わる。reduce のときは遷移の部品の動きをすべて止めるので、同じくすぐ切り替わる。遷移中（200〜250ms）の押下は `::view-transition` が受け止め、どこにも届かない。カードのダブルタップの2回目が、まだ見えていない新しい画面のボタンに届かないようにするため。キーボードの入力は遷移中も新しい画面に届く。告知の中のリンク（ホームと作成画面の、設定の AI のキー・利用状況の額への移動）は、行き先の欄へスクロールとフォーカスを移すので `ScreenLink` にせず、画面をつながない。上部の帯・左の帯・下のタブバーは遷移中も名前付きで止まって見え、本文だけが動く。遷移が終わった後に本文の薄く出る動きをやり直さないよう、遷移中の `.app-main` は長さ 0 にして動きを終わらせておく（名前を外すと動きが始め直される）。

| 画面 | 操作・きっかけ | 実装 | 時間 | イージング | reduce のとき |
|---|---|---|---|---|---|
| 全画面 | 進む（ホームの App・画像の準備・最近のAI結果、AI結果と共有の行、設定の利用状況・サポート）と戻る（← ○○へ戻る）で、前の画面が逆へ少し滑って消える | `screen-transition.css` `::view-transition-old(root)` | `--motion-base` | `--ease-out` | 動かさない |
| 全画面 | 同じく、新しい画面が 1.25rem 横から入る。戻るときは `--screen-direction` が -1 になり向きが逆 | `screen-transition.css` `::view-transition-new(root)` | `--motion-base` | `--ease-out` | 動かさない |
| 全画面 | 上部の帯・左の帯・下のタブバーは止まって見え、中身が違うときだけ薄く入れ替わる（つなぎの部品の既定の長さ） | `screen-transition.css` `::view-transition-group(*)` `::view-transition-old(*)` `::view-transition-new(*)` | `--motion-base` | `--ease-out` | 動かさない |
| ホーム → 作成画面 | 押した App のカードが作成画面の見出しへ形を変えてつながる | `screen-transition.css` `::view-transition-group(compose-hero)` `::view-transition-old(compose-hero)` `::view-transition-new(compose-hero)` | `--motion-slow` | `--ease-out` | 動かさない |
| 全画面 | 画面を開いたとき本文が薄く出る（遷移中は長さ 0 にして遷移に任せる） | `motion.css` `.app-main` | `--motion-fast` | `--ease-out` | そのまま（透明度だけ） |

## お知らせ

| 画面 | 操作・きっかけ | 実装 | 時間 | イージング | reduce のとき |
|---|---|---|---|---|---|
| 作成画面・共有・AI結果・書き出し | 「コピーしました」「ダウンロードを始めました」「評価を送りました」などの成功のお知らせが上から入り、`--motion-notice-hold`（4秒）後に消える。失敗のお知らせは消えない | `passing-status.css` `.passing-status` | `--motion-base`、`--motion-notice-hold` 後に `--motion-close` で消える | `--ease-out` | 透明度だけで出て消える |

## ダイアログ

| 画面 | 操作・きっかけ | 実装 | 時間 | イージング | reduce のとき |
|---|---|---|---|---|---|
| 全画面 | ダイアログが開くとき、少し下から浮かぶ | `motion.css` `dialog[open]` | `--motion-base` | `--ease-out` | 透明度だけ |
| 全画面 | ダイアログの背景が薄く出る | `motion.css` `dialog[open]::backdrop` | `--motion-base` | `--ease-out` | そのまま（透明度だけ） |
| 作成画面 | 離脱の確認ダイアログを閉じるとき、背景が消える | `compose-dialog.css` `.compose-dialog[data-closing]::backdrop` | `--motion-close` | `--ease-out` | そのまま（透明度だけ） |
| 作成画面 | 離脱の確認ダイアログを閉じるとき、本体が少し沈んで消える | `compose-leave-guard.tsx` | `MOTION_CLOSE_SECONDS` | `EASE_OUT` | 透明度だけ |
| 作成画面 | 離脱の確認ダイアログのボタンの色 | `compose-dialog.css` `.compose-dialog__actions button` | `--motion-fast` | `--ease-out` | 止める |

## 一覧と結果

| 画面 | 操作・きっかけ | 実装 | 時間 | イージング | reduce のとき |
|---|---|---|---|---|---|
| AI結果・園の共有 | 一覧が出るとき少し上がる | `ai-results/results.css` `.ai-results-history` | `--motion-base` | `--ease-out` | 透明度だけ |
| AI結果 | 絞り込みで一覧が入れ替わるとき薄く出る | `ai-results/results.css` `.ai-results-history--swapped` | `--motion-toggle` | `--ease-out` | そのまま（透明度だけ） |
| AI結果・園の共有 | 行を押した手応え | `ai-results/results.css` `.ai-results-history__item` | `--motion-fast` | `--ease-out` | 止める |
| AI結果・園の共有・管理 | 新しく届いた行が入る | `arriving-rows.tsx` | `MOTION_BASE_SECONDS` | `EASE_OUT` | 透明度だけ |
| AI結果 | AI App の絞り込みの選択の印が滑る | `ai-results/feature-carousel.tsx` | `MOTION_BASE_SECONDS` | `EASE_OUT` | 動かさない |
| ホーム | 「もっと見る」で「すぐ使う」の2段目の場所が開き、下を押し下げる | `home-quick/styles.css` `.home-quick__more` | `--motion-slow` | `--ease-out` | 止める |
| ホーム | 開いた2段目の App が弾んで出る | `home-quick/styles.css` `.home-quick__more > .home-quick__row` | `--motion-base`、`--motion-slow` | `--ease-out`、`--ease-spring` | 止める |
| ホーム | 「もっと見る」の矢印が回る | `home-quick/styles.css` `.home-quick__chevron` | `--motion-slow` | `--ease-spring` | 遷移なし |
| ホーム | お気に入りの並べ替えでカードが滑る | `routes/home.tsx` | `MOTION_SLOW_SECONDS` | `EASE_OUT` | 動かさない |
| 作成画面 | 生成した結果と文章の結果の節が少し上がって出る | `compose-screen.css` `.compose-layout__result > :not(.text-draft-editor-frame)` `.compose-layout__result .text-result__section` | `--motion-base` | `--ease-out` | 透明度だけ |
| 作成画面 | 下書きの欄が順に薄く出る（間隔 `--motion-stagger`） | `compose-screen.css` `.compose-layout__result .text-draft-editor > :where(h2, p:not([role]), fieldset, .text-draft-editor__field, .text-draft-editor__actions)` | `--motion-base` | `--ease-out` | そのまま（透明度だけ） |
| 作成画面 | 個人情報の注意が上から入る | `compose-screen.css` `.compose-privacy-hints` | `--motion-base` | `--ease-out` | 透明度だけ |
| 作成画面 | 下書きの枠が少し上がって出る | `shared-form/styles.css` `.text-draft-editor-frame` | `--motion-slow` | `--ease-out` | 透明度だけ |
| 作成画面 | 生成できるようになると、生成のカードが薄く濃い面に変わり、角に光が灯る。生成中と確認前は元に戻る | `compose-screen.css` `.compose-submit-card::before` `.compose-submit-card::after` | `--motion-base` | `--ease-out` | 遷移なし |
| 作成画面 | 共通フォームの結果の欄が薄く切り替わる | `shared-form/styles.css` `.shared-form-panel` | `--motion-base` | `--ease-out` | 止める |
| 管理 | 新しい招待の行が上がって入る | `invitations/styles.css` `.management-row[data-arrived]` | `--motion-base` | `--ease-out` | 止める |
| 管理 | 新しい招待の行が一度光る | `invitations/styles.css` `.management-row[data-arrived]::after` | `--motion-slow` | `--ease-out` | そのまま（透明度だけ） |
| 利用状況 | 残枠の輪が回り込んで出る | `usage/styles.css` `.usage-ring__value` | `--motion-slow` | `--ease-out` | 止める |

## 押下と状態の印

| 画面 | 操作・きっかけ | 実装 | 時間 | イージング | reduce のとき |
|---|---|---|---|---|---|
| 全画面 | ボタンを押すと縮み、色が変わる | `styles.css` `button` | `--motion-fast` | `--ease-out` | 色だけ（遷移なし） |
| 全画面 | 主リンクを押すと縮む | `styles.css` `.primary-link:not(button)` | `--motion-fast` | `--ease-out` | 遷移なし |
| 全画面 | 入力欄の枠と光 | `styles.css` `input:where(:not([type="radio"], [type="checkbox"]))` | `--motion-fast` | `--ease-out` | 遷移なし |
| 全画面 | ナビの項目を押すと縮み、色が変わる | `styles.css` `.app-nav a` | `--motion-fast` | `--ease-out` | 遷移なし |
| 全画面 | ナビの項目の下地の色 | `styles.css` `.app-nav a::before` | `--motion-fast` | `--ease-out` | 遷移なし |
| 全画面 | ナビの選択の印がナビで移ったときだけ滑る | `app-shell.tsx` | `MOTION_BASE_SECONDS` | `EASE_OUT` | 動かさない |
| ホーム | App のカードを押すと縮む | `styles.css` `.ai-app-card` | `--motion-fast` | `--ease-out` | 止める |
| ホーム | 「すぐ使う」の App を押すと縮み、色が変わる | `home-quick/styles.css` `.home-quick__app` | `--motion-fast` | `--ease-out` | 止める |
| ホーム | お気に入りの星を押すと縮み、離すと弾んで戻る | `home-favorites/styles.css` `.home-favorite__toggle .line-icon` | `--motion-slow` | `--ease-spring` | 止める |
| 設定 | 表示テーマのつまみが滑る | `styles.css` `.theme-options::before` | `--motion-toggle` | `--ease-out` | 止める |
| 作成画面 | コピー・補助のボタンを押すと縮む | `compose-screen.css` `.compose-copy` `.compose-secondary` | `--motion-fast` | `--ease-out` | 止める |
| 作成画面 | 劇脚本の登場人物を外すボタン | `geki-compose/styles.css` `.geki-compose-remove` | `--motion-fast` | `--ease-out` | 止める |
| 作成画面 | 共通フォームのボタン | `shared-form/styles.css` `.shared-form button` | `--motion-fast` | `--ease-out` | 止める |
| 作成画面 | 下書きの欄のボタン | `shared-form/styles.css` `.text-draft-editor button` | `--motion-fast` | `--ease-out` | 止める |
| 画像の作成 | 結果のボタン | `image-generation/styles.css` `.image-generation-result button` | `--motion-fast` | `--ease-out` | 止める |
| 画像の作成 | 準備中のお知らせのボタン | `image-generation/styles.css` `.image-availability-notice button` | `--motion-fast` | `--ease-out` | 止める |
| 画像の作成 | 生成中の正方形の仮の枠の地の色が、完成で画像の面の色へ替わる | `image-generation/styles.css` `.image-generation-frame` | `--motion-base` | `--ease-out` | 遷移なし |
| 画像の作成 | 完成した画像が仮の枠と同じ位置に薄く出る | `image-generation/styles.css` `.image-generation-frame img` | `--motion-base` | `--ease-out` | 遷移なし |
| ログイン | 2段階認証のコードが違うとき入力欄が揺れる | `two-factor/styles.css` `.two-factor-code[data-rejected]` | `--motion-slow` | `--ease-out` | 止める |
| ログイン | 続けて違うとき、反対向きの揺れで始め直す | `two-factor/styles.css` `.two-factor-code[data-rejected="odd"]` | 上の行と同じ | 上の行と同じ | 止める |

## Jelly の動くアイコン（HIRANO-855・HIRANO-905 の本人の依頼による例外）

ボタン・生成待ち・できた印・空の案内・表示テーマの絵の動きは、本人が選んだ [madeofjelly](https://www.npmjs.com/package/madeofjelly)（MIT、版を固定）をそのまま使う。動きの長さはアイコンごとに決まった約 1.1〜1.7秒（チェックが最短、月が最長）で、100〜250ms の決まりの外に置く。動くのは絵だけで、ボタンの処理も次の操作も待たせない。色は文字と同じにし、できた印は成功の色、空の案内の箱と生成待ちの絵はアクセントの文字の色にする（塗りのボタンの上では文字の色のまま）。表示テーマの絵だけは、1色にすると顔が見えなくなるので Jelly の元の色で出す。無効なボタンでは動かさず、押して弾む絵はキーボードの操作でも動かさない。音は鳴らさない。ビルドで著作権の表示が消えるため、同じ文を `apps/client/public/licenses/madeofjelly.txt` で配る。

| 画面 | 操作・きっかけ | 実装 | 時間 | イージング | reduce のとき |
|---|---|---|---|---|---|
| 作成画面・共有 | 生成（鉛筆・絵）、版の保存（旗）、共有（紙飛行機）のボタンを押すと、絵が弾んで元に戻る | `jelly-label.tsx` | Jelly の既定 | Jelly の既定（ばね） | 動かさない |
| 作成画面・共有・AI結果・管理 | コピー・画像の保存・書き出しができたときだけ、絵が一度チェックになって元に戻る | `jelly-done-mark.tsx` | Jelly の既定 | Jelly の既定（ばね） | 動かさず、静止したチェックに替える |
| 作成画面 | 生成を待つ間、鉛筆（文章）か絵（画像）が 2.6秒ごとに動く。生成が終わると止まる | `jelly-waiting.tsx` | Jelly の既定 | Jelly の既定（ばね） | 動かさない |
| 作成画面・メールの確認・AI結果・園の共有 | 生成とメールの確認ができた印のチェックと、一覧が空のとき（絞り込みで0件になったときを含む）の案内の箱が、出たときに一度動く | `jelly-arrival.tsx` | Jelly の既定 | Jelly の既定（ばね） | 動かさず、チェックと箱は見える |
| 設定 | 表示テーマを選ぶと、選んだ太陽・月・四角の絵が一度動く（キーボードで選んだときも） | `theme-options.tsx` | Jelly の既定 | Jelly の既定（ばね） | 動かさない |

## ログイン画面のキャラ（HIRANO-983 の本人の依頼による例外）

ログイン画面の5つの実のキャラは、本人の依頼（「ログイン画面なんか可愛くしたい！」、参考は Ooli の弾む登場と瞬き）で作った飾りで、100〜250ms の決まりの外に置く。入力とログインの処理は動きを待たない。くり返す動き（瞬き・挨拶の交代・漂い）は入力していない間だけ流し、入力欄にフォーカスがある間と送信中は止める。文字を1つ打つたびに動くものは作らない。

| 画面 | 操作・きっかけ | 実装 | 時間 | イージング | reduce のとき |
|---|---|---|---|---|---|
| ログイン | 画面を開くと、5つの実のキャラが順に弾んで登場する | `login-friends/styles.css` `.login-friend__figure` | `--motion-friend-hop`、遅れ `--motion-stagger` ずつ。表情が変わるときの傾きは `--motion-slow` | `--ease-out`、`--ease-spring` | 弾まずに最初から並ぶ |
| ログイン | サインインが通ると、ホームへ移るまでの間だけ跳ねる（移るのは待たせない） | `login-friends/styles.css` `.login-friends[data-mood="delighted"] .login-friend__figure` | `--motion-friend-hop`、遅れ `--motion-stagger` ずつ（登場は並べて残し、表情が戻っても登場し直さない） | `--ease-out` | 跳ねず、笑顔だけ |
| ログイン | 入力欄にフォーカスすると、顔がフォームの方へ寄る | `login-friends/styles.css` `.login-friend__face` | `--motion-slow` | `--ease-out` | すぐに切り替わる |
| ログイン | 入力していない間、ときどき瞬きする | `login-friends/styles.css` `.login-friend__blink` | `--motion-friend-idle` | `--ease-in-out` | 目を開けたまま |
| ログイン | 入力していない間、ときどき「^ ^」の目になる | `login-friends/styles.css` `.login-friend__beam` | `--motion-friend-idle` | `--ease-in-out` | 出さない |
| ログイン | 吹き出しの言葉が変わると、吹き出しが出直す。待っているときの挨拶だけ `--motion-slow` 遅れて出し、欄から送信ボタンへ移る一瞬には出さない | `login-friends/styles.css` `.login-friends__bubble` | `--motion-slow` | `--ease-spring` | 透明度だけで出る |
| ログイン | 入力していない間、「おかえり」と時間帯の挨拶が交代する（「おかえり」の側） | `login-friends/styles.css` `.login-friends__words--first` | `--motion-friend-greeting` | `--ease-in-out` | 「おかえり」だけを出す |
| ログイン | 同じ交代の、時間帯の挨拶の側 | `login-friends/styles.css` `.login-friends__words--second` | `--motion-friend-greeting` | `--ease-in-out` | 出さない |
| ログイン | 背景の星・丸・雲がゆっくり漂う。待っているとき以外の表情では止まる | `login-friends/styles.css` `.login-friends__bit` | `--motion-friend-greeting` | `--ease-in-out` | 止める |

## 待ちの表示

待ち時間を表す動きだけ、ゆっくり繰り返す。

| 画面 | 操作・きっかけ | 実装 | 時間 | イージング | reduce のとき |
|---|---|---|---|---|---|
| 全画面 | 読み込み中の骨組みに光が流れる | `parts.css` `.skeleton::after` | `--motion-shimmer` | `--ease-in-out` | 透明度の明滅だけ |
| 全画面 | 「生成中」の札の点が明滅する | `parts.css` `.chip[data-tone="busy"]::before` | `--motion-shimmer` | `--ease-in-out` | そのまま（透明度だけ） |
| 作成画面 | 「下書きを作っています」に光が流れる | `generation-progress.css` `.generation-progress__label::after` | `--motion-shimmer` | `--ease-in-out` | 止める |
| ログイン前 | セッションの確認中に輪が回る | `styles.css` `.session-spinner` | 760ms | linear | 回さず、透明度の明滅だけ |

## 起動演出（HIRANO-595 の決定どおりの例外）

起動演出は本人の決定（ログイン前は「5つの実」、ログイン中は短い版）で作った特別な場面で、100〜250ms の決まりの外に置く。時間とイージングはここに記録し、変えるときは HIRANO-595 の決定と合わせる。ログイン前の「5つの実」は CSS でも motion でもなく Canvas に毎フレーム描くので、表の照合の外にある。長さは `launch-intro/orchard/timeline.ts` の `ORCHARD_DURATION_MS` で、reduce のときはログイン前でも短い版になり Canvas を描かない（`launch-intro-store.ts` の `decideLaunchIntro`、drive の launch-intro が確かめる）。

| 画面 | 操作・きっかけ | 実装 | 時間 | イージング | reduce のとき |
|---|---|---|---|---|---|
| 起動演出（ログイン中の短い版） | 光が開く | `launch-intro/launch-intro.css` `.launch-intro[data-kind="brief"][data-phase="opening"] .launch-intro__bloom` | 900ms、遅れ 120ms | cubic-bezier(0.22, 1, 0.36, 1) | 出さない |
| 起動演出（ログイン中の短い版） | マークが落ち着く | `launch-intro/launch-intro.css` `.launch-intro[data-kind="brief"][data-phase="opening"] .launch-intro__mark` | 900ms | cubic-bezier(0.22, 1, 0.36, 1) | 止める |
| 起動演出 | 演出が消えて画面へつながる（長さは `launch-intro-overlay.tsx` が渡す） | `launch-intro/launch-intro.css` `.launch-intro[data-leaving]` | --launch-intro-leave-ms、--launch-intro-leave-delay-ms | ease-out | 透明度だけで 200ms |
