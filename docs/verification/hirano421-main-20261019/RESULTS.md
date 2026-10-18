# HIRANO-421 限定E2Eの結果

## 補強後の最終実測 integration-05

検査code `adc6f9967f6abb616927e9cebef6519adf2aaf13`、製品source `17e8a17a021d08a527d5086ec4854253194e68f7`。2026-10-19 04:51:13〜04:52:12 JST、50件中39成功・11失敗、exit1。失敗集合は04と同じ7園保持＋4横溢れで、期待を弱めていない。原本 `evidence/raw/integration-05/results.json` は374381 bytes、SHA256 `4d83d7228430b225366bd31f19a72cfa8c3b6ccb5974b03e6e9f9b48cf34e58c`。

- 同sourceの `prepare-build.json` はHEAD17e8、`pnpm build` exit0。receipt SHA256 `6d5490f21a1a9e79f20a08e7ed5c1089c7d31368322885b5fd23f3261dab8721`、build log SHA256 `239ceb3c097700d8dccd6c3408f76620941b1185aeb3d267ea518eaeb250ff5f`。原本へreceipt本体とhashを保存し、API distと配信Web全276ファイルのpath/bytes/hashを実行前後に取得、一致をassertした。ビルドがsourceから生成された手続きの証拠と実行bundleの実測hashを対応させたもので、再現ビルドの独立検証ではない。
- homeは両viewportで6入口link＋園select＋home navの8対象を測定し、到達性を確認した。他ページの測定は従来どおり。
- logout直後、実401による失効確認直後の現在documentで旧本人/園/全入力が不在。その後の別URL再訪でも不在をassertし、両ケース成功。遅延旧200の競合配送は依然未実施。
- D1 instance `241820d4-7bf4-4ee9-95e9-bb9c0d455e8f`。前後ともuser4/org2/member4/session4/aiRun0、user ID列hash `89e053e3167ed25cd72a52be2171d05835c66c5d66ae2a9536f67eb585cae26c`。正式migration21本、Node fetch/browser routeの外部試行0。Miniflare dispose=true、server listening=false、portClosed=true、cleanupErrors空。
- API既存検査と並行したが、その入力は本専有dirを参照しないことを検索で確認。integration-05の前後build manifestも一致した。並行負荷下の所要時間を単独性能評価には使わない。

最終実測の動画は専用WTの `docs/verification/hirano421-main-20261019/evidence/video/integration-05/` 配下。2本とも同D1/sourceに対応し、最終manifestでファイルhashを再照合する。全時間再生・PR動画添付は未実施。

| ファイル | bytes | SHA256 |
|---|---:|---|
| `page@16fe698c05ff47f0dd02b3a171c7feb4.webm` | 5406620 | `ac08e923ad7650de503a8bcdc07fedc580a8bdfd7cf23415b8d688e795ae000c` |
| `page@b66151a945842906b43ddd8babba6e3c.webm` | 625195 | `03d098cfa80157dec5c20a2f7dcbb3ca8d63148b50e0de086bf6342c7a27b5d3` |

ffprobeは両方exit0でVP8 640×960、owner 51.36秒／member 9.72秒を読み取った。原本は `video-owner-metadata`／`video-member-metadata` のlog/receipt。全時間を目視再生した証拠ではない。

`proof-audit-01` はexit0。実測原本hash、50caseと生logの完全一致、検査3ファイル、正式migration21本、動画2本、同D1、276 build前後manifest、旧04保全、2reviewの実contextと保存raw hashを一括照合した。E2E判定はfalse・39/11のまま検査しており、この監査成功を製品合格へ読み替えない。

## 必須検査と提出単位

`final-verify-02` は `f3102b0b97ab2c8b6c0d99c574f88e17a157d96a`、Node 24.11.0、2026-10-19 04:55:10〜05:02:44 JSTで `pnpm verify` exit0。lint、workspace境界、型チェック、root563/API364/DB15の計942試験、Web build、Worker dry-runが成功した。logは97749 bytes、SHA256 `903c232d9a1de76b261f6f329156e5465702380202451c8a7fe708524698fce5`。receiptと生logをGit外に保存した。

先行 `final-verify-01` もexit0だが、その開始HEADはb798118で検査補強前。最終版の代用にせず補強後に02を実行した。以後の変更は結果・説明・判断文書だけで、実測code adc6f99と必須検査時の検査codeは同じ。必須検査の成功は39/11の限定E2Eを合格へ変えない。

PRはbase mainの新規Draftとして検査資産だけを提出し、mergeしない。公開後のPR head/base・自然CI・Linear同Issue読戻しは `evidence/raw/` に保存し、最終 `evidence/raw/manifest-final.json` へhash/sizeを含める。manifest自身は自己hash循環を避けて一覧から除外し、そのhashを最終返答に示す。ローカルの生証拠はGitへ入れず、このWTを保全する。

Linear HIRANO-421はIn Progress/partialを維持する。既知の園保持・4横溢れと元の実機/Provider/費用/本番等の受入は未達。PR作成と検査資産の提出はIssue全体の完了ではない。

以下は補強前の原本04と試行履歴の記録。05の結果と混同しない。

## 補強前の判定 integration-04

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
| integration-05 | 39／11 | 独立レビューを受けbuild対応・home園select/nav・現在documentの消去判定を補強し同じ失敗集合を再実測 |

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

## 旧checkpoint 04:45 JST

2026-10-19 04:45 JST。独立Sol 6.1/high 2担当が同じ `review-prompt.md`、code b798118、integration-04を読み取りレビュー中。相互回答なし。検査sourceは固定し、結果文書のみ主担当が編集する。必須verify・新PR・自然CI・Linear最終読戻しは未完。

履歴復元時に2026-10-03のpstack相談を現在依頼と二度取り違えた。現在の正本は2026-10-19 04:41 JSTの421復旧指示と専用README/todo。無関係なpstack検査を421の成功へ算入しない。pstack設定・製品の変更なし。以後は本限定成果の提出を継続する。
