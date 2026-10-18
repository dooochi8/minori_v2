# HIRANO-421 限定E2Eの結果

## 判定

2026-10-19 JST。製品source `17e8a17a021d08a527d5086ec4854253194e68f7`、検査code `b7981181a1785dd84a2f4fe617f751acef346de2` の `integration-04` は **50件中39成功・11失敗、exit 1、ok=false**。製品全体の合格ではない。独立レビュー、必須検査、PR/CI/Linearの提出状態は末尾へ追記する。

2026-10-19 04:28:33〜04:29:21 JSTに実行した。結果原本は `evidence/raw/integration-04/results.json`、256986 bytes、SHA256 `e0d3ddee0d7fbd9674c58de6d71075b0b7911310faa1efd386ded8a2e6862663`。コマンドreceipt `evidence/raw/integration-04.json` は上記HEAD、Node v24.11.0、exit 1、signal null、logErrors空を記録している。

## 実行した検証

`record-command.mjs integration-04 node …/run.mjs integration-04` をNode 24.11.0で実行した。Playwrightは既存runtimeの絶対pathを指定し、Chrome 155.0.8059.80の専用headless contextで実操作した。新依存・ブラウザの追加インストールはない。

| 対象 | 結果 | 実観測 |
|---|---|---|
| 5フォーム入口・戻り・未入力 | 成功5 | ホーム表示名、href、h1、空入力、上部 `/runs`、下部ホーム、browser Back |
| 入力離脱guard | 成功5 | 初期focus、Escape、入力保持、起点focus復帰、明示破棄 |
| minori AI disabled／未登録URL | 成功1 | disabled・aria-disabled・linkなし。直URLはfixture HTTP200とrouter404表示 |
| 画像準備入口 | 成功1 | 未選択upload disabled、ホーム復帰。実uploadは未実施 |
| 園B選択→reload | 失敗7 | home、mail、seisaku、nurie、illust、youroku、imageでBから先頭Aへ戻る |
| 375px通常／320px CSS文字200% | 成功10・失敗4 | 横溢れと実DOM fragmentへのpointer到達を測定。4フォームで横溢れ |
| keyboard | 成功6 | ホームから有効5入口と画像準備へTab・focus-visible・Enter |
| 管理API Role | 成功5 | owner/admin 200、member/outsider 403、anonymous 401。同D1の実HTTP |
| member画面 | 成功1 | 5フォーム・画像入口へ到達、管理alert、招待フォームなし |
| Session | 成功3＋login1 | reload本人照合、logout、D1失効後実401と旧本人/園/フォーム不在 |
| 実行境界 | 成功1 | 同D1、AI Run0、Provider無注入、計測したNode fetch/browser外部試行0 |

## 未達と最小再現

### 既知の園保持gap

同一ownerが所属する園A/Bを用意し、7経路でB `audit421-garden-b` を選択、選択値Bを確認してreloadするとA `audit421-garden-a` へ戻る。原本の `observations.garden-*` に前後値を保存した。期待をAへ弱めず7件をfailedとした。既知の共通query保持問題として同421に記録し、重複Issueは作らない。製品コードの修正は今回の専有外。

### 320px・CSS文字200%の横溢れ

各フォームへ実ログインで移動し、viewport 320×900、root `font-size:200%`、computed 32pxを設定してdocumentのclientWidth/scrollWidthと全要素の右端を測る。375pxではこの4件の横溢れを観測しなかった。

| フォーム | clientWidth | scrollWidth | 超過 | 原本の最遠右端 |
|---|---:|---:|---:|---:|
| mail | 320 | 328 | 8px | `.mail-compose-badge` 327.890625px |
| seisaku | 320 | 360 | 40px | `.seisaku-compose-badge` 360.40625px |
| illust | 320 | 333 | 13px | `.illust-compose-badge` 332.703125px |
| youroku | 320 | 378 | 58px | `.youroku-compose-badge` 377.734375px |

対応する `apps/client/app/*-compose/styles.css` のheading flexとbadgeの `flex:0 0 auto` が実測要素に対応するが、原因修正や製品全体の調査は未実施。原本のケース分類は `unclassified` を保全し、ここでは実DOMの横溢れ再現として報告する。home/nurie/imageは320pxのroot横溢れを観測しなかった。これはOS Dynamic Type、実機、全テキストの欠け・重なりの受入ではない。

## fixtureの訂正と失敗履歴

| run | 成功／失敗 | 失敗を残したまま行った訂正 |
|---|---|---|
| integration-01 | 39／11 | 園selectのaccessible label完全一致が不正。7件は製品の園保持根拠に採用しない |
| integration-02 | 37／13 | labelをregexに訂正しB→reloadAを初めて実測。homeのnearest scrollによるnav遮蔽、imageのinline bbox中央空白をfixture由来と切り分け |
| integration-03 | 38／12 | 手動相当のcenter scroll後にもhitを測定しhomeへの到達を確認。imageのinline中央空白はまだ失敗 |
| integration-04 | 39／11 | `getClientRects()` の各実fragment中心でhitを測り、画像戻りlinkの文字fragmentへの到達を確認。四角形の空白中心の誤判定を訂正 |

最終版もelementFromPointの実hitと包含関係を必要とし、viewport内にあるだけで合格にしていない。操作可能なfragmentが1つあるかを測る限定判定であり、全文字の非遮蔽ではない。center scroll前のnearest計測も原本に残す。製品の7園保持・4横溢れは訂正前後とも失敗のまま。

`startup-01/02` と `binding-probe-01` のinline module起動はD1取得で進まず専用プロセスを終了した。SIGKILL receiptを保持し、後の `.mjs` 起動成功で消していない。内部原因は未確定。startup-03とintegration-01〜04は終了済み。

## 同D1・停止・動画

integration-04のD1 instanceは `3c74c503-0f53-4b37-8b84-07dce1296e25`。前後ともuser4、org2、member4、session4、aiRun0で、user ID列のhashも一致した。これはlogout/再login/失効を含む最終countであり、操作中ずっと同じsession集合だったという意味ではない。正式migration21本の名前とhashを `fixtureAudit.migrations` に保存した。

終了時にbrowser contextとbrowserをcloseし、HTTP server listening=false、Miniflare dispose=true、専用port closed=true、cleanupErrors空を実測した。外部試行0はNode global fetchと専用browser routeの計測境界に限る。OS全体やChrome自身の背景通信を監査したとはしない。

動画はすべて専用WTの `docs/verification/hirano421-main-20261019/evidence/video/integration-04/` 配下。raw/screenshots/videosはGitへ入れない。以下2本は原本metadataとファイルhashを最終manifestで照合する。GUIでの全時間再生・PRへの動画添付は未実施であり、親のGUI作業や製品変更の動画受入を代替しない。

| ファイル | bytes | SHA256 |
|---|---:|---|
| `page@9fe5d7ad97ffe6fc1a143540830defd5.webm` | 3950674 | `6ae24425604434ec1412fe1b0c7ff0419a3d7c95366347e64c2b694d027eb227` |
| `page@629fbaa4103c3fcd7c364a7fc7e3e748.webm` | 438062 | `9c562a6cdd1cedf54955f6af9156ac2b75062b85dfb570d6691a5850f995a485` |

## 境界と未実施

- default createAppとbuilt Webをfixture HTTP bridgeで接続した。配信基盤の本番HTTPを受け入れたとはしない。HTTP200のSPA fallbackに対する `/ai/unlimited` のReact418原文を保存し、当該URLの418のみ既知fixture差として安全検査から除外した。他pageerrorは失敗にする。418の内部原因を確定したとはしない。
- 実Provider、実費、実メール、実upload、生成・編集・明示保存・Version・ShareSnapshot、全園状態、全Roleの画面操作、旧実200遅延配送競合は未実施。生成操作ゼロなのでlocalMock生成の受入でもない。
- 実機、Safari、Edge、VoiceOver、OS文字倍率、公開・deploy、Phase0総合受入は未実施。production runnable=false、HIRANO-460/481本人ゲートを維持する。
- 検査資産のレビューやpnpm verifyが通っても、上記11失敗と未達は解消しない。Issue全体をDoneにしない。

## 提出checkpoint

2026-10-19 04:45 JST。独立Sol 6.1/high 2担当が同じ `review-prompt.md`、code b798118、integration-04を読み取りレビュー中。相互回答なし。検査sourceは固定し、結果文書のみ主担当が編集する。必須verify・新PR・自然CI・Linear最終読戻しは未完。

履歴復元時に2026-10-03のpstack相談を現在依頼と二度取り違えた。現在の正本は2026-10-19 04:41 JSTの421復旧指示と専用README/todo。無関係なpstack検査を421の成功へ算入しない。pstack設定・製品の変更なし。以後は本限定成果の提出を継続する。
