# HIRANO-476 イラスト画像接続の検証

2026-10-17 JST。**ローカル検証・モック画像、実API未使用**。

最新版は末尾の「main 74c4c6f 統合後の再検証」。それ以前の節は各固定版の履歴であり、最新mainの成功証拠へ読み替えない。

## P2対応前の対象と依存

P2対応前の実画面・録画の対象は `b48b59ceb44f4d460a9e0fdd77e10d86d6fca464`。専用branchは `codex/HIRANO-476-image-flow`、worktreeは `/Users/norihitohirano/.codex/worktrees/hirano-476-image-flow/minori_v2`。

PRのbaseは `codex/HIRANO-475-image-run-artifacts`。共通PR118の `64af9042edfd17b7050fa7b1c5dc5d4e8ed86515` を通常mergeした。未マージのPR117 `a70a820d73908ac367cc09b3500ab555f34d4c0c` とPR114 `cab3d56e29569e0dc89fccadc75a7b9187ab7b9d` を含む。PR115非依存。mainへ入った扱いにしない。

共通版 `9c155e6` はブラウザfetchのreceiverを修正し、`d48bd71` は未確定の親Runからの再生成を拒否する。`64af904` の変更はローカルfixtureのdrainだけで、製品コードはd48版と同じ。共通API/client/DB/Manifestの所有者は475であり、476では編集していない。通常Manifestの `runnable:false` を維持する。上流PR118の記録のみ最終head `ea545f56adf0b22436779c7f4eb78f0b010ac395` は未mergeで、取込済み64afとの変更は475の検証文書1本だけとGitHub compareで確認した。

## 変更した動作

イラスト固有の入力・確認・routeを共通 `useImageGeneration` へ接続した。入力を編集すると確認を取り消し、生成ボタンは確認済みの正規化snapshotだけを送る。availability、busy、共通actionで実行を制御し、Run状態の複製や独自endpointを追加しない。

成功時は共通画像表示と認証付きPNGダウンロードを使用する。園・本人scopeで再mountし、園切替確定時はURLのrunIdを除く（P2対応後はorganizationIdも除く）。URLとブラウザストレージに入力や画像を保存しない。成否不明は同じ入力を自動再送せず、再確認・履歴へ案内する。

## 実画面の正常経路

専用Chromium 151.0.7922.34、1280×800px、架空owner/園、自分が起動した5475 fixtureを使用。実ループバックHTTP、使い捨てMiniflare D1/R2、合成Providerを通した。ページAPIの差し替えはせず、専用ブラウザの外部通信を遮断した。

1. 空欄では内容欄へfocus。内容・画風を入力し、個人情報確認と確認済み表示へ進んだ。確認だけではPOSTもrunIdも発生しない。
2. 生成をダブルクリックし、受付POSTは1件、新Runは1件だった。保存済み画像1枚を表示した。
3. 再読み込みで同じrunIdと画像を復元し、入力2欄は空になった。追加POSTは0件。
4. 画面のPNGダウンロードを完了し、PNG signature・寸法・bytes・SHA-256をD1メタデータとR2再取得結果へ照合した。

| 項目 | 実測 |
| --- | --- |
| Run | `a5146af0-bbba-40ea-b2f3-303c140b1f8f` |
| Artifact | `artifact:a5146af0-bbba-40ea-b2f3-303c140b1f8f` |
| file | `generated:a5146af0-bbba-40ea-b2f3-303c140b1f8f` |
| 状態 | succeeded / settled / completed |
| PNG | 1024×1024、5,331 bytes |
| SHA-256 | `14b6aface443f0a41907ba4fb64a06ec593c0c7792f614333613ddfe0173423b` |
| 照合 | D1、R2再取得、画面downloadが一致 |
| 消費画像枠 | D1記録で1 |

同じfixture process内の再読込による保持の証拠であり、fixture終了後の復元や本番運用の証拠ではない。白い合成PNGで、AI画像品質を評価しない。

## 操作動画

専用ブラウザの単一ページを `BrowserContext.recordVideo` で連続収録し、`context.close()` をawaitしてflush後、`video.saveAs()` で保存した。静止画連結・擬似画面・擬似保存は使用していない。保存ボタンは追加せず、既存の自動保存と再読込で保持を示した。

- 原本: `/private/tmp/hirano476-video/illust-2026-10-17T06-02-40.502Z/illust-continuous.webm`
- 再生用MP4: 同フォルダの `illust-continuous.mp4`。H264、719,009 bytes、SHA-256 `979284ca24c029bedf23ab801ef3b91dd98896975a68026c962e450355651a7f`。
- 長さ・寸法: WebM/MP4とも38.84秒、1280×800、25fps、971フレーム。編集せず再エンコードし、長さと全フレーム数が一致した。
- 実ブラウザ再生: WebMはcurrentTime=1.523711、MP4は1.531063。両方readyState=4、error=null。MP4は `mp4-playback.json` に記録。
- 操作と再生の結果: 同フォルダの `result.json`。
- 保存照合: 同フォルダの `persistence-match.json`、downloadは `minori-image.png`。
- 画面: 同フォルダの `saved-image.png`。
- 起動・D1/R2照合ログ: `/tmp/hirano476-browser-fixture-64af904.log`。

動画はGitへ入れない。GitHubのIABは未認証でprivate repoを表示できず、ChromeのCUA接続も利用不可だったため、PRへのGUI添付は未達。PRとLinearに原本の絶対pathを関連付け、Codex上でローカル再生できる形で提示する。

## 別Runと主体境界

最初の録画試行では、画面からRun `062646bb-f29a-4179-a870-cd796750a567` を作り、保存・reload・downloadが通った。続けた再生成は別Run `ada46dbe-c0f5-460f-b2f3-50f93d4c3277` を保存したが、30秒以内の画面成功表示待ちでtimeoutとなった。後続のIABから同じ再生成Runを再取得すると保存画像を表示した。自動的な成功表示の確認と混同しない。失敗試行の `partial.webm` は正常経路動画として扱わない。

その後、製品コードが同一の `72fc5fcf7f19ddc42ea19331b54bb57de62aaaf3` で追加試行を実施。観測上限を120秒にして、親Run `d7991e36-2023-4450-94bd-2195ca04875e` から子Run `d5f3d9f8-b4d0-4693-b07c-1295a277eff5` への再生成を確認した。送信parent_run_idと202 receiptの親IDが一致し、子の保存画像は自動表示された。親子は各1画像枠を消費し、元Runも再取得できた。再生成クリックから保存画像確認までは約8秒。最初のtimeoutの原因を特定したとは主張しない。

入力がある園切替で破棄確認を経ると、runId・旧画像・入力が消えた。ownerからログアウトしてmemberへ切り替え、同じ園のowner Runは403・画像0枚・入力空だった。別の認証HTTP読取でも、正常動画のRunと画像配信はmemberに403を返した。

追加試行の `result.json` と `boundary-match.json` は `/private/tmp/hirano476-video/illust-2026-10-17T06-07-58.494Z/`。49.2秒の追加連続原本も同フォルダの `illust-continuous.webm` に保持した。これは正常経路の38.84秒動画とは別成果物。HTTPの読取証拠は `/tmp/hirano476-current-http-boundary.json`。IABでも園切替後のURLからrunIdが消え、画像0・入力2欄空を確認し、`/tmp/hirano476-garden-reset-72fc.json` とPNGを保存した。

旧checkpoint `a785cdf…d79a830` ではrefused/empty/unknownの画像0枚表示、unknown再送停止、園切替時のrunId/旧画像除去、320×740pxで横overflowなしを確認した。これらの旧版部分証拠を最新版の全受入達成へ読み替えない。ログと診断は `/tmp/hirano476-outcome-runs.json`、`/tmp/hirano476-browser-fixture.log` に保持する。

## P2対応前の失敗・通信・Session境界

製品コードが同一の `2c8ea0f41929e20ea05c128ba9879c361d5f2bf6` で追加確認した。既存64afの専用fixtureを一時出力先へ複製し、合成ProviderのHTTP400と取消済みRun、架空Session失効のstdin操作を加えた。共通ファイルや製品コードは編集せず、公開test APIも追加していない。fixture原本・複製のSHA-256と差分目的は `failure-fixture-manifest.json` に記録した。

| 対象 | 実画面で確認した結果 |
| --- | --- |
| refused / empty / failed / unknown / cancelled | それぞれの説明を表示し、画像・「保存したイラスト」見出しは0。自動POSTは0 |
| 結果GET通信失敗 | 成否不明と再確認を表示。再確認のGETで既存画像へ戻り、新規POSTは0 |
| 画像GET・download通信失敗 | 画像読込失敗と再読込、download失敗を明示。download成功として扱わない |
| 受付202後の応答喪失 | ダブルクリックでもPOST1。runIdを捏造せず、入力保持・新規送信無効・履歴案内となり、自動再送しない |
| 遅れた結果200と園切替 | 園切替後に応答を解放してもrunId・旧画像・入力は復活しない |
| 遅れた結果200とログアウト・別本人 | ログアウト後、さらにmemberログイン後まで保持した旧owner応答を解放しても画像0・入力空 |
| D1 Session失効 | 保存画像の再確認GETが401となり、画像・download操作を除去。次のログイン操作でメール入力画面へ進む |

通信のabortと遅延はブラウザtransportへ意図的に注入した。遅延にはfixtureの実際の200応答を保持して使用した。取消は受付直後・worker claim前の使い捨てD1状態を作り、実workerで精算したもので、利用者向け取消操作の検証ではない。Session失効は再確認時の検知を確認し、無操作中の自発的な失効検知を主張しない。

最初の追加runnerは設定リンクの表示条件を誤り、14ステップ後に終了した。全体成功とはせず、完了した独立assertionだけを再利用した。続くSession境界runnerは全体成功・30.12秒、別本人まで遅らせるrunnerも全体成功・7.2秒で、いずれも実ブラウザ再生readyState=4/error=null。待ち条件と一時script変数の修正は検証手順だけの変更で、製品修正とは扱わない。

証跡は `/Users/norihitohirano/.codex/visualizations/2026/10/17/01a14834-8b3d-7e70-a02e-ef4ed22ec037/illust-flow/failure-session-evidence.json` と同フォルダの各result/追加動画。正常経路の38.84秒MP4とは分けて保持する。

## P2対応前の検査と独立レビュー

型検査・lint・関連16件とbuildは接続段階で合格。全体検査ではroot471件・API360件・DB15件の計846件、lint・境界・型・Web/Worker buildが合格。最終の `pnpm verify` は製品コード固定版 `ab9e1fe54cded44b4955fc2ab4a6c0ca428566ad` から実行し、ログは `/tmp/hirano476-verify-ab9e1fe.log`。fixtureだけの64af更新で検査を中断せず、製品コードが同じ範囲の結果だけを再利用する。途中で終了130にした旧版検査2本は合格に数えない。最終結果と最終headのCIはPR・Linearへ記録する。

独立した2本が `9c155e6…1b6e2f0` と `d48bd71…ab9e1fe` のdeltaを読取レビューし、両方P1/P2なし。64af統合後も固有コード差分は同一で、diff SHA-256は `c5ee879e93b5ea72a46e81e7d2b368217129a3e4bce9649c84cae8452c8128a2`。根拠は `/tmp/hirano476-review-evidence.json`。両者の最新turn_contextで `gpt-6.1-sol` / `xhigh` を照合した。同一モデルの独立レビューであり、モデル多様性・内部推論深度・OS強制read-onlyを主張しない。

## 残条件

実Provider通信・実画像品質・実費・本番配備・公開判断・画像共有は未実施。VoiceOver・iOS実機、PRへのGUI動画添付は残る。P2対応前の失敗・通信・Session境界と、修正後に再確認した境界は対象版を分けて記録する。Issueは完了扱いにせず、人の確認待ちを維持する。

## P2: 非先頭園のreload復元

PR119の指摘を製品SHA `ff9ee91e3f06b276c017eef66c2a1a53673bdd5c` で再現した。2園目 `empty-garden` でRun `5ecd3cbf-10bc-4ab6-be08-540f54d6ab37` を生成・保存した後、reloadで `preview-garden` へ戻り画像0になった。回帰チェックは `Reload did not restore non-first garden: expected empty-garden, actual preview-garden, saved image count 0` で失敗した。先頭園の既存動画と旧版846件/CI合格を、このケースの成功証拠へ広げない。

再利用する実行可能な確認は `tests/helpers/hirano476-illust-scope-regression.mjs`。既存の使い捨てfixtureを5475で起動し、既存Playwrightのモジュールパスを `PLAYWRIGHT_MODULE_PATH` へ渡してNode 24で実行する。新規依存は追加せず、標準の単体テストとは分けた実ブラウザ回帰確認として扱う。2園目の入力→確認→生成→保存→reload後の同じ園/Run/file→PNG downloadを連続録画し、成功時はPNG寸法・bytesも検査する。

修正前のJSON・原本部分動画・失敗ログはpersistent成果の `second-garden-red-*` に保存した。診断用catchの変数scopeの修正はテスト出力だけで、復元の期待条件を変えていない。共通のURL/初期園scope契約は475が所有し、476で二重実装しない。共通固定版51ce4b9を通常mergeし、固有routeだけで所属園の復元と手動園切替時の両URLキー除去を消費した。共通ownerファイルは編集していない。

### 修正後の実測

製品固定版は `fc470dcbba783db6f30c6d2921335f572e7a459f`、共通checkpointは `51ce4b9a70e5e7dc3b14ad8a24a8d7075d0e42b8`。共通の全受入完了を意味するcheckpointではない。

同じ回帰チェックはgreenになった。2園目 `empty-garden` でRun `a60a9a5f-5dc6-4057-afe8-5e41ca0ef7fd` を生成し、reload後も同じ園・Run・fileを表示した。ダブルクリックの202受付は1件、reloadの追加POSTは0。入力2欄は空。fileは `generated:a60a9a5f-5dc6-4057-afe8-5e41ca0ef7fd`、Artifactは同Runの `artifact:`。PNGは1024×1024・5,331 bytesで、D1/R2/downloadのSHA-256は `14b6aface443f0a41907ba4fb64a06ec593c0c7792f614333613ddfe0173423b` で一致した。

新しい主動画はpersistent成果フォルダの `second-garden-flow.webm` と `second-garden-flow.mp4`。単一ページの連続録画27.64秒・691framesを編集せずMP4へ変換した。MP4は1280×800・669,856 bytes、SHA-256 `659a42f21a0eb932fc7c262dd95643699526b012a737f6eb51c623315e82bdec`。原本とMP4を実ブラウザで再生し、readyState=4/error=null。旧38.84秒の先頭園動画は別の証拠として残した。同じfixture process内でのreload保持であり、本番・fixture終了後・実AI品質の証拠ではない。

追加境界のRun `61562f7a-1a5d-41d4-acff-d3f626ed9ee4` でも非先頭園から復元・download照合が通った。手動切替でrunId/organizationId/旧画像を除去。不一致・未所属・削除済み園・園IDなし旧URLはいずれも画像0・download操作0。別本人はRunとfile取得が403・画像0。fixtureの実200応答を遅延させても、園切替後に旧画像は復活しなかった。追加境界動画は36.2秒で実再生readyState=4/error=null。遅延以外の応答差替えは行っていない。

固定base/head `51ce4b9…fc470dc` を独立した2本が読み取りレビューし、両方P1/P2なし。固有コードと回帰helperのdiff SHA-256は `60bb443398cb6c597c356bf886fbc8690df16a458548e98d8ee863071f549146`。各turn_contextでgpt-6.1-sol/xhighを照合した。相互の回答を渡していない。同一モデルで、OS強制read-onlyや内部推論深度を観測したとは扱わない。レビュー担当はブラウザ・試験を実行していない。

Session境界も修正後に再実行した。旧ownerの実200応答をログアウト後、さらにmemberログイン後まで保持して解放しても画像0・入力空。後者の連続動画は13.04秒。架空ownerのD1 Sessionを2件失効させ、保存画像の再確認GETが401になると画像/download操作を除去し、ログイン画面へ進んだ。無操作中の自発検知ではない。Session動画は65.96秒、両方とも実ブラウザ再生readyState=4/error=nullで、新規POST0。制御入力口を閉じて起動した最初の試行は未完了として停止し、成功結果に含めない。既存fixtureの一時複製・合成成功Run・stdinによる失効だけを用い、製品/sharedファイルと公開APIは変更していない。原本/複製のSHA-256と変更目的は `scope-session-fixture-manifest.json`、操作と結果は `scope-session-result.json` / `scope-late-identity-result.json`。

修正後の型検査・lint・関連23件・Web buildは合格。全体 `pnpm verify` と最終head CIの結果はPR119・HIRANO-476へ記録する。旧版846件と旧ff9のCIを修正後の成功へ読み替えない。

回帰を再実行する際は、専用worktreeでWeb build後に既存fixtureを5475へ起動し、次の環境変数を明示する。標準単体テストとは別の実ブラウザ確認で、結果JSONには実行時のHEADを保存する。

```sh
PLAYWRIGHT_MODULE_PATH=<既存ローカルPlaywrightの絶対パス> \
HIRANO476_UPSTREAM_SHA=51ce4b9a70e5e7dc3b14ad8a24a8d7075d0e42b8 \
node tests/helpers/hirano476-illust-scope-regression.mjs
```


## main 74c4c6f 統合後の再検証

2026-10-17 18:28 JST時点。PR118のsquash着地 `74c4c6f1632b498ec2dec4095ac3added6de218f` を通常mergeした製品固定版は `048edf156996a9fc31b0fa29dd7a77edf762394b`。mergeの両親は旧PR head `fb78605267ece721d3673199916be977ed834ad9` とmain74。main74の全treeが上流 `cb10c68371d9af3bbc3285d2edf5ee46f93c1780` と一致することを取得して確認した。

squash由来のadd/add 5件は、親の権限指定に沿ってmain74/cb10の正本blobをそのまま採用した。新しい共有修正はない。mainとの差分はIllust固有9pathだけで、全9件のblobはfb78605と一致した。共通API、image-generation、ai-results、園scope hooks/model、packagesのtree一致も照合した。最初の競合attemptと過去時点のowner gateは成功扱いせず、解消後のmerge-checkpointを別に保持する。

### 新版の検査とレビュー

固定048edf1で `pnpm verify` はexit 0。基本495・API360・DB15、計870件が全件成功し、skip/cancel/failは0。lint、workspace境界、型、Web/Worker buildも通過した。Node 24.11.0 / pnpm 11.19.0で実行し、build出力31件のhashを保存した。DB移行が出力待ちになる間も中断・skip・検査緩和は行っていない。deployはdry-runのみで、本番配備はしていない。

main74…048edf1の固定9pathと同一rubricを、別コンテキストの読取担当2本が独立レビューした。両方no findings、P1/P2なし。各実turn_contextで要求したgpt-6.1-sol/xhighと一致を確認した。相互の回答は共有せず、同一モデルであること、内部推論深度とOS強制read-onlyを観測していないことを保持する。旧版のレビューを流用していない。以後の更新は検証文書2本だけとし、製品コード・テスト・回帰helperが048edf1と一致することを最終headで照合する。最終head CIはPR119とHIRANO-476へ別途記録する。

### 新版の主要操作と保存

専用origin `http://127.0.0.1:5479`、Chromium 151.0.7922.34で、非先頭園 `empty-garden` の入力→個人情報確認→明示生成→自動保存→reload→PNG downloadを連続操作した。確認だけではPOSTはなく、ダブルクリックでも受付POSTは1件。reload後は同じ園・Run・fileの画像1枚へ戻り、入力2欄は空、追加POSTは0だった。

| 項目 | 新版実測 |
| --- | --- |
| Run | `4e4923a6-e0da-426e-b5fa-80bed1aeb05a` |
| file / Artifact | 同Runの `generated:` / `artifact:` |
| 状態 | succeeded / settled / completed |
| PNG | 1024×1024、5,331 bytes |
| D1 / R2実bytes / download | SHA-256 `14b6aface443f0a41907ba4fb64a06ec593c0c7792f614333613ddfe0173423b` で一致 |
| 成功消費 | 1画像クレジット |

正本のPNG SHA-256は `14b6aface443f0a41907ba4fb64a06ec593c0c7792f614333613ddfe0173423b`。D1メタデータ・R2再取得・画面downloadの3者がこの同じ値だった。白い合成PNG・合成Provider・使い捨てMiniflare D1/R2を使っており、実Providerや実AI品質の証拠ではない。同一fixture process内のreload保持である。

主動画 `illust-main-flow.webm` / `illust-main-flow.mp4` は13.2秒、330frames、1280×800。単一ページの実操作を連続収録し、静止画連結・編集・音声追加はしていない。MP4はH264、554,582 bytes、SHA-256 `191f0e58e50e1c38bb3693de8056c825c79fb013408d9baf50538fafe2f9d3e0`。原本とMP4の長さ・全フレーム数が一致し、両方実ブラウザで再生した。原本currentTime=1.508503、MP4=1.521247、いずれもreadyState=4/error=null。旧27.64秒・38.84秒動画は旧版のまま保持する。

### 新版の境界

専用補助を新しい出力へ機械的に適応し、実HEAD・上流SHA・5479・fresh run token・repo cleanを起動時に検査した。正本previewとmain74のsource一致、複製前後のhash/diffを記録した。fixture以外の外部通信は遮断し、製品や共有helperを編集していない。

| 対象 | 新版で得た結果 |
| --- | --- |
| 入力・再生成 | 空入力focus、確認だけではPOSTなし。親 `54f14b10-4ff8-4b49-9d8b-a4b35be82e56` から子 `a9996c66-ccc3-442a-8b25-471649417b9b` を生成。実202のRun ID・parent IDを照合し、親子ともD1/R2へ保存・各1画像クレジット。元Runも再取得できた |
| 非先頭園・scope | 別Run `d540df46-51d0-4fa4-8679-4a842f15b448` でもreload/downloadをD1/R2と照合。手動園切替で両URLキーと画像を除去。不一致・未所属・存在しない削除模擬園・園IDなし旧URLは画像/download操作0 |
| 別本人・遅延 | 別本人のRunとfileは実403。旧本人の実200を保持し、園切替後やlogout後、さらに別本人login後に解放しても旧画像・入力・downloadは復活しない |
| 非成功5種 | refused / empty / unknown / failed / cancelledを実保存Runから表示。画像・保存見出し・download操作0、自動POST0。unknownは新規実行を無効にする |
| 通信 | 詳細GET失敗から再確認GETで既存画像へ復帰。画像GET・download失敗を明示。実202後の応答喪失ではダブルクリックでもPOST1、runId捏造なし、入力保持・自動再送なし |
| Session | 使い捨てowner Sessionを実D1で2件失効。loopback実401の後にだけdone markerを生成し、UI再確認GETも実401。画像/download除去と次のlogin導線を確認 |

通信abort/遅延はtransportへの注入で、遅延応答は実200、応答喪失は実202を取得してから注入した。cancelledはqueuedで永続化・再読取してから実dispatcherで精算し、利用者向け取消操作とは区別する。Sessionは再確認時の検知であり、無操作中の自発検知ではない。追加動画は再生成27.28秒、scope11.04秒、別本人遅延4.4秒、通信/Session32.68秒で、それぞれ実再生を確認した。

最初の境界補助は受付応答observerがnullを記録し、最終assertionで失敗した。画面操作だけをもって全体成功とはせず、red result・動画を保持した。補助だけを実 `route.fetch()` の202 body検査と同じ応答のfulfillへ変更し、新しいfixture/runで全体成功を取得した。製品修正や期待条件の緩和ではない。通信/Session補助の初回起動は自動承認レビュー期限切れで未実行、環境が許す1回の再試行で起動し成功した。単独Session補助は、同じ版/条件の通信補助と別本人遅延補助で責任が全て満たされ、追加の未解決懸念がないため重複実行しなかった。

### 成果物と残条件

新版一式はCodex成果物 `illust-flow/main-74c4c6f-integration/`。`media-evidence-manifest.json` が役割・成功/失敗・bytes/hashを列挙し、`acceptance-summary.json`、`persistence-match.json`、`reviews.json`、`verify-build-proof.json`、各run resultとfixture manifest、動画を関連付ける。過去のmanifestは上書きしない。自分のfixtureだけを停止し、5479 LISTENなしを確認した。

通常Manifestの `runnable:false` を維持する。実Provider/実画像品質/費用承認、本番配備・公開、VoiceOver/iOS実機は未達。動画GUI添付と手動mergeは親担当で、担当からは通常branch pushとPR/レビュー記録までとする。HIRANO-476はIn Reviewへ戻し、Doneにはしない。
