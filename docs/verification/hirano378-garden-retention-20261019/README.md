# HIRANO-378 園選択保持の限定実装

結論はpartial。通常の7経路のreload保持は赤7件→緑7件になった。実Sessionと現在Membershipを再確認してから候補を採用し、確定logout/401と別本人の境界を確認した。ただしURL表示園から内部fallback園への明示切替、既存consumerのhash保持、最終版の独立2レビューが未解決で、merge-ready・HIRANO-378 Doneではない。

対象baseは `17e8a17a021d08a527d5086ec4854253194e68f7`、最終製品変更は `ab72b1d8a886d8f4d9462a09f59c8468c405e72d`。以後の専用検証ハーネス/報告の変更は製品3ファイルを変更しない。[evidence-index.json](./evidence-index.json) に製品・試験・built bundle・結果原本・動画のSHA256を記録した。最終Git head、CI、PR read-backはローカルhandoffに記録する。

## 証拠の水準

通常built SPAをheadless Chromeで実操作し、実createApp、使い捨て同一D1/R2、実登録/Session Cookieを使用した。DB状態変更とMockは合成fixture内だけ。3テキスト画面の生成はserver-owned Mockを使い、実Provider・実費・本番品質の証拠ではない。7経路の保持検証ではfeature runnableはfalseのまま。全fixtureは終了時にloopback server停止とMiniflare disposeを確認した。

hook probeは実React/useGardensとHTTPを使う補足検査であり、通常画面の代替ではない。コピー検査はnative clipboard呼出しを転送する観測wrapperを使い、fulfilledのpayloadとOS read-back一致を3画面で確認した。最初のコピー読取不一致の原因は確定しておらず、失敗原本も保持している。

## 受入表

結果原本のルートは `/private/tmp/hirano378-garden-retention-20261019/`。表中の名前はその配下の `results.json` を指す。旧版の合格を修正版へ転用せず、製品修正後にnormal画面を再実行した。

| ID | 結果 | 確認した範囲・残条件 | 原本 |
|---|---|---|---|
| G01 | pass | home/Core5/image-prepの7経路で明示B→reloadB。Run追加0 | green-final |
| G02 | pass | Core5/home/settings/usage/members/runs/imageのSPA遷移とreload | boundary-final |
| G03 | pass | 失敗→retry、実際のmember.created_at順変更で[A,B]→[B,A]、同hook memory優先 | reorder-final、hook-final |
| G04 | pass | malformed/未知版/過大/不正ID/非所属/別本人を拒否。詳細はadapter6試験 | boundary-final、review-green-02.log |
| G05 | pass | 同じ園へ所属する別本人へ候補を移さず、旧callbackを拒否 | boundary-final、hook-final |
| G06 | pass | 退園/所属停止/園停止/削除/Role変更/所属0を現在一覧で反映 | boundary-final |
| G07 | pass | loginのhook未mount logout、初回実401、永続候補のみの一時get拒否logout | boundary-final |
| G08 | pass | 旧実200/401を新本人の新選択後に配送し、現Session/園/候補を維持 | boundary-final |
| G09 | partial | 通常Core5の中止/Escape/確定/同園/focus/入力保持はpass。URL表示B→内部既定Aの保存はfail | boundary-final、flows-final |
| G10 | limited pass | mailのdialog中Back/Forward・連続履歴を実操作。他4画面の同履歴条件は未実行 | boundary-final |
| G11 | partial | 3テキストRunとmail sourceRunのURL優先、5機能の無効対象拒否はpass。URLからの明示切替はfail。実画像Runの有効URLは未実行 | flows-final |
| G12 | partial | homeのquery/hash/filter、通常生成1回・GET再訪はpass。Core5園切替でhash欠落5件。再生成・受付不明の実HTTP faultは未実行 | boundary-final、flows-final |
| G13 | pass / 保存保証外あり | getter/get/set/remove拒否で白画面なし、SSR/容量拒否のadapter試験。物理remove拒否後の新documentまで削除保証しない | boundary-final、review-green-02.log |
| G14 | pass | 実HTTPで未認証401、非所属/職員403、Draft別園404。端末候補は認可正本でない | boundary-final、flows-final |
| G15 | pass（合成） | 3Run/Draft/Version/SnapshotのID/本文/版数1とDB全行hashを維持。園選択だけのRun/Mock/credit追加0 | flows-final |

## 3通常画面の連続操作

mail/seisaku/yourokuそれぞれ入力→確認→Mock生成→全編集欄の変更（改行・最終欄空欄を含む）→版保存→reload復元→nativeコピー→園内共有を実行した。Runの元結果は不変、Draftの編集値・Version1件・ShareSnapshot本文を実GETで照合した。同fixtureの生成は3回、Runも3件で、選択だけの追加は0。[evidence-index.json](./evidence-index.json) のflows-finalに各ID・本文hash・コピーread-backを収録した。

## 残件と所有境界

- URL表示B→hook内部fallbackAの確定選択がcacheへ残らないことを通常mailで再現した。表示scopeを渡すconsumer連携が必要。route/selector/navigation guardは専有path外のため未変更。同園callbackの無条件保存やDOM/location逆参照で回避しない。
- Core5のhash欠落は失敗assertを残す。各routeはbaseとbyte一致（`consumer-source-audit.json`）。現headの動的失敗＋不変ソースの証拠であり、別のbaseline browser実行をしたとは主張しない。PR125–132の未統合修正を混ぜていない。
- 最終版の独立レビューはAのみ有効。Bは回答混入のため独立性を満たさない。詳細は[1回目](./review-round1.md)と[2回目](./review-round2.md)。新contextの追加許可/親側レビューが必要。
- 元421で残る4CSS overflow（mail8px/seisaku40px/illust13px/youroku58px）は未修正・未再検査。
- server user_preferences、端末間/タブ間同期、タブ終了後保持、固定Cloudflare URL、iPhone/iPad、Xcode署名・実機、TestFlight、Provider品質/費用、本番公開は未検証/未実装を維持する。

## 品質・安全・実行原本

security-reviewで未信頼Storage→Session本人→現在Membership→表示/choose、確定logout、旧応答、サーバー認可の境界を確認した。保存するのはversion/userId/gardenIdだけ。Token、園名、Role、入力、Run/Draft/受付keyを追加保存しない。API/contracts/schema/migration/依存/lockfile/既存offline domainは未変更。mockは検証専用で本番設定を変更しない。

主担当のdeslop/no-commentsを単一passで実施し、独立2レビューへ同じ品質観点を渡した。追加専用childは起動しないという親境界を守った。Storage読取拒否のレビュー所見はredを観測後に修正した。並び替え検査の誤りも修正し、旧名前変更だけのpassを順変更の証拠に数えない。

`pnpm verify` の最終実行原本は `/private/tmp/hirano378-garden-retention-20261019/verify-final.{json,log}`。exit 0が確認できたときだけ合格とする。初回verify-01はharness未使用importで失敗、verify-02はレビュー修正のため所有process groupをSIGINTしexit130。574 root試験まで成功したが全体合格には数えない。最終CIも実行前課金停止なら未実行と扱い、rerun/課金変更をしない。

動画はevidence-indexの絶対path/hashで引き渡し、Git/APIへアップロードしていない。親によるGUIでのPR添付と再生確認は未完了。Linearは親だけが最終書込/同Issue read-backを行う。378の元release完了条件を残し、Doneへしない。
