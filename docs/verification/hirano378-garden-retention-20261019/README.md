# HIRANO-378 園選択保持の限定実装

結論はpartial。通常の7経路のreload保持は赤7件→緑7件になった。実Sessionと現在Membershipを再確認してから候補を採用し、確定logout/401と別本人の境界を確認した。ただしURL表示園から内部fallback園への明示切替と既存consumerのhash保持は未解決で、merge-ready・HIRANO-378 Doneではない。最終レビュー・一括検証・CIはそれぞれ別の成否としてlocal final handoffへ記録する。

対象baseは `17e8a17a021d08a527d5086ec4854253194e68f7`。ab72b1dの後、450a7dbへの新しい独立2レビューで見つかった所属0後のmemory復活と初回401＋読取拒否を修正した。[evidence-index.json](./evidence-index.json) の製品・試験・built bundle・結果原本・動画SHA256と、local final handoffの最終Git blobを対応させる。runtimeに記録されたheadが修正前commitの場合もあり、実行時headを後のcommitへ書き換えずsource hashで区別する。最終pnpm verifyはcommit後の固定headで行う。

## 証拠の水準

通常built SPAをheadless Chromeで実操作し、実createApp、使い捨て同一D1/R2、実登録/Session Cookieを使用した。DB状態変更とMockは合成fixture内だけ。3テキスト画面の生成はserver-owned Mockを使い、実Provider・実費・本番品質の証拠ではない。7経路の保持検証ではfeature runnableはfalseのまま。全fixtureは終了時にloopback server停止とMiniflare disposeを確認した。

hook probeは実React/useGardensとHTTPを使う補足検査であり、通常画面の代替ではない。コピー検査はnative clipboard呼出しを転送する観測wrapperを使い、fulfilledのpayloadとOS read-back一致を3画面で確認した。最初のコピー読取不一致の原因は確定しておらず、失敗原本も保持している。

## 受入表

結果原本のルートは `/private/tmp/hirano378-garden-retention-20261019/`。表中の名前はその配下の `results.json` を指す。製品修正後にnormal画面を再実行した。boundary-review3は17 pass/6 failで、5hash失敗と履歴待機timeoutを含む。履歴のURL待機を補正したhistory-review3は1 pass。flows-review3は4 pass/2 failで、既存URL切替失敗とyouroku再訪timeoutを含み、同条件の単独再実行flows-review3-retryは通常3フロー・URL優先・不変性の5件を通過した。最初のtimeout原因は確定せず、失敗原本を保持する。

| ID | 結果 | 確認した範囲・残条件 | 原本 |
|---|---|---|---|
| G01 | pass | home/Core5/image-prepの7経路で明示B→reloadB。Run追加0 | green-review3 |
| G02 | pass | Core5/home/settings/usage/members/runs/imageのSPA遷移とreload | boundary-review3 |
| G03 | pass | 失敗→retry、実際のmember.created_at順変更で[A,B]→[B,A]、同hook memory優先 | boundary-review3、hook-review3 |
| G04 | pass | malformed/未知版/過大/不正ID/非所属/別本人を拒否。詳細はadapter8試験 | boundary-review3、review3-green-focused-02.log |
| G05 | pass | 同じ園へ所属する別本人へ候補を移さず、旧callbackを拒否 | boundary-review3、hook-review3 |
| G06 | pass | 退園/所属停止/園停止/削除/Role変更/所属0を反映。同hookのB→empty→[A,B]でも破棄済Bは復活しない | boundary-review3、hook-review3 |
| G07 | pass | hook未mount logout、初回実401、初回401＋getter/getItem一時拒否→同document再login→物理削除→reload A | boundary-review3 |
| G08 | pass | 旧実200/401を新本人の新選択後に配送し、現Session/園/候補を維持 | boundary-review3 |
| G09 | partial | 通常Core5の中止/Escape/確定/同園/focus/入力保持はpass。URL表示B→内部既定Aの保存はfail | boundary-review3、flows-review3-retry |
| G10 | limited pass | mailのdialog中Back/Forward・連続履歴を実操作。他4画面の同履歴条件は未実行 | history-review3 |
| G11 | partial | 3テキストRunとmail sourceRunのURL優先、5機能の無効対象拒否はpass。URLからの明示切替はfail。実画像Runの有効URLは未実行 | flows-review3-retry |
| G12 | partial | homeのquery/hash/filter、通常生成1回・GET再訪はpass。Core5園切替でhash欠落5件。再生成・受付不明の実HTTP faultは未実行 | boundary-review3、flows-review3-retry |
| G13 | pass / 保存保証外あり | getter/get/set/remove拒否で白画面なし、SSR/容量拒否のadapter試験。物理remove拒否後の新documentまで削除保証しない | boundary-review3、review3-green-focused-02.log |
| G14 | pass | 実HTTPで未認証401、非所属/職員403、Draft別園404。端末候補は認可正本でない | boundary-review3、flows-review3-retry |
| G15 | pass（合成） | 3Run/Draft/Version/SnapshotのID/本文/版数1とDB全行hashを維持。園選択だけのRun/Mock/credit追加0 | flows-review3-retry |

## 3通常画面の連続操作

mail/seisaku/yourokuそれぞれ入力→確認→Mock生成→全編集欄の変更（改行・最終欄空欄を含む）→版保存→reload復元→nativeコピー→園内共有を実行した。Runの元結果は不変、Draftの編集値・Version1件・ShareSnapshot本文を実GETで照合した。同fixtureの生成は3回、Runも3件で、選択だけの追加は0。[evidence-index.json](./evidence-index.json) のflows-review3-retryに各ID・本文hash・コピーread-backを収録した。

## 残件と所有境界

- URL表示B→hook内部fallbackAの確定選択がcacheへ残らないことを通常mailで再現した。表示scopeを渡すconsumer連携が必要。route/selector/navigation guardは専有path外のため未変更。同園callbackの無条件保存やDOM/location逆参照で回避しない。
- Core5のhash欠落は失敗assertを残す。各routeはbaseとbyte一致（`consumer-source-audit.json`）。現headの動的失敗＋不変ソースの証拠であり、別のbaseline browser実行をしたとは主張しない。PR125–132の未統合修正を混ぜていない。
- 旧2回目のBは回答混入のため独立性を満たさない。[1回目](./review-round1.md)・[2回目](./review-round2.md)を保全し、追加許可後は回答を構造的に除外した新2contextで[回復レビュー](./review-round3.md)を実施。修正後の同2contextへの固定入力再レビューはlocal final handoffへ記録する。
- 元421で残る4CSS overflow（mail8px/seisaku40px/illust13px/youroku58px）は未修正・未再検査。
- server user_preferences、端末間/タブ間同期、タブ終了後保持、固定Cloudflare URL、iPhone/iPad、Xcode署名・実機、TestFlight、Provider品質/費用、本番公開は未検証/未実装を維持する。

## 品質・安全・実行原本

security-reviewで未信頼Storage→Session本人→現在Membership→表示/choose、確定logout、旧応答、サーバー認可の境界を確認した。保存するのはversion/userId/gardenIdだけ。Token、園名、Role、入力、Run/Draft/受付keyを追加保存しない。API/contracts/schema/migration/依存/lockfile/既存offline domainは未変更。mockは検証専用で本番設定を変更しない。

主担当のdeslop/no-commentsを単一passで実施し、独立2レビューへ同じ品質観点を渡した。追加専用childは起動しないという親境界を守った。Storage読取拒否のレビュー所見はredを観測後に修正した。並び替え検査の誤りも修正し、旧名前変更だけのpassを順変更の証拠に数えない。

`pnpm verify` の最終実行原本は `/private/tmp/hirano378-garden-retention-20261019/verify-final.{json,log}`。exit 0が確認できたときだけ合格とする。verify-01はharness未使用importで失敗、verify-02はレビュー修正のためSIGINTしexit130。450a7dbの実行も追加修正のためexit130。574/575 root試験までの成功を全体合格に数えない。最終CIも実行前課金停止なら未実行と扱い、rerun/課金変更をしない。

動画はevidence-indexの絶対path/hashで引き渡し、Git/APIへアップロードしていない。親によるGUIでのPR添付と再生確認は未完了。Linearは親だけが最終書込/同Issue read-backを行う。378の元release完了条件を残し、Doneへしない。
