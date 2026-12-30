# Webアプリシェル

対象: HIRANO-378 / REQ-PLAT-01, REQ-APP-01, REQ-APP-02, REQ-APP-03 / T-PLAT-01, T-UI-01

## 実装範囲

`/` はSession復元を入口にし、認証済みの場合だけホームを表示する。`/settings` は同じSession境界を使い、表示テーマとこの端末のログアウトを提供する。既存の `/login`、`/register`、`/verify-email` は独立routeのまま維持する。

Sessionは次の状態を混同しない。

- `restoring`: 復元中の進捗表示
- `signed_out`: ログイン・新規登録への導線
- `error`: 通信または不正応答を示し、再試行を提供
- `authenticated`: ホームまたは設定を表示

復元処理はAbortControllerと試行世代を持つ。画面破棄またはログアウトで世代を無効化し、遅れて完了した復元結果がログアウト後の表示を上書きしない。

ログアウトすると、設定画面の読み込みや操作のうち後から API に届いたものが401になる。`useSession` は離れる理由の文を1つだけ覚え、遅れて届いた401で消したり置き換えたりしない（HIRANO-864）。

- 覚える時：`markSignedOut` は本人の操作の文を必ず覚える。続けて別の操作（削除の依頼とログアウトなど）が成立したら、後の操作の文に替わる。ログアウトの要求そのものの401も本人の操作として扱い、期限切れの文を覚える。読み込みやほかの操作の401で気づいた期限切れは `markSessionExpired` を使い、まだ何も覚えていないときだけ覚える。
- 確かめ直し（`refresh`）を受けない画面：覚えている間のログイン済み・規約の再同意待ち・削除待ち・確認中・ログアウト済み。ログイン済みなら「確認中」へ替えてカードを外し、後片付けの間に一覧を取り直し続けないようにする。後片付けや確認に失敗した画面の「もう一度確認する」は確かめ直す。
- 消す時：確かめ直して、ログインが残っている（ログイン済み・規約の再同意待ち・削除待ち）と分かったとき。

規約の再同意待ち・削除待ちの画面のログアウトも `markSignedOut` を通し、設定画面と同じ文と後片付けにする（HIRANO-918）。`SessionEntry` が `markSignedOut` を必ず受け取る型なので、渡し忘れは型検査で止まる。端末に利用者の印を書いている間にログアウトしたら、書き終わるのを待ってから、書けた利用者の下書きと印を消す。書けなかったときは前の利用者の分を消す。待つ間に画面を離れても消す。

## 未接続データと準備中機能

園所属APIは現時点で存在しないため呼び出さず、既定表示を「未接続」とする。表示モデルは `unconnected`、`empty`、`failed`、`ready` を別状態として定義し、固定のデモ園や所属済み表示を作らない。

Core 6のAI Appはすべて `coming_soon` で、遷移先を持たないdisabled buttonとして表示する。UIがあることをProvider接続済み、実行可能、品質確認済みの証拠にはしない。

## 表示と端末対応

- 375px: 1列カード、上部ヘッダー、下部ナビゲーション
- 768px: 2列カード、上部ヘッダー、下部ナビゲーション
- 1280px: 3列カード、園状態・利用者を含むサイドバー
- Safe Area: 上下左右の `env(safe-area-inset-*)` を主要シェルと固定ナビゲーションへ適用
- テーマ: light / dark / system。`localStorage` には `minori:theme` の許可値だけを保存し、Storage getter・読取・保存が拒否された場合もsystem表示へ安全に戻す
- アクセシビリティ: skip link、見出し構造、`aria-current`、状態のlive region、フォーカス表示、reduced-motion、タッチ端末から分離したhover
- コントラスト: shell内のブランド、補助ラベル、主要CTAはlight / dark / system-darkですべて4.5:1以上

## 2026-09-22 JST ローカルブラウザ確認

実Providerを呼ばないローカルSessionスタブ（API 8798）とReact Router開発サーバー（Web 5178）を使用した。各状態と375 / 768 / 1280pxのスクリーンショットをブラウザ検証時に取得した。

| 対象 | 結果 |
| --- | --- |
| 復元中 | progress表示と説明を確認 |
| 未認証 | password入力をホームに出さず、login / register導線を確認 |
| 通信失敗 | alert、再試行、login導線を確認 |
| 認証済み | ユーザー名、園未接続、disabledの6 Appを確認 |
| 設定 | 3テーマ、テーマ即時反映、プロフィールは表示のみを確認 |
| ログアウト | 成功後に認証済みUIが消え「ログアウトしました」を確認 |
| 375 / 768 / 1280px | `scrollWidth === viewport width`、1 / 2 / 3列とナビゲーション切替を確認 |
| 既存認証画面 | login入力、register入力、無効なverify-email linkのerror表示を確認 |

## 未検証・後続Gate

- 固定Cloudflare URL、remote D1/R2、実Provider接続
- iPhone / iPad実機、Xcode署名、TestFlight
- VoiceOverと実機Dynamic Type。CSSはrem/clampで追従するが、適合済みとは扱わない
- 園API接続後のempty / failed / ready実データ表示
- AI Appの実行、Provider品質、保存・共有
- logoutと既存offline draft adapterの認証イベント接続
