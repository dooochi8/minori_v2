# 回答を除外した独立レビューの回復

親06:14JSTの追加許可で、新しいexplorer contextを2本だけ起動した。対象は450a7dbd46aeadb20919a8f6bf0ce300ed1eec18。製品・試験・harness・仕様だけの54ファイルを独立ディレクトリへGit blobから抽出し、旧回答、review-round文書、結果JSON、親統合所見、.gitを含めなかった。両者へ同じprompt/manifestを渡した。

- package manifest SHA256: `880e7cf56133e1b0cb8f706e3055b5d10948266666a8748ba3e2fc6ab6d04732`
- prompt SHA256: `d5ca66c9c82bfbbb5386902d203d452ef0c6bb3b159cb2a91011a2022dc30152`
- A session: `01a150e0-104c-7100-9491-04a35bdc78dc`
- B session: `01a150e0-2bb8-71e0-95e3-b679b00aa9b6`

両者は全54ファイルのsize/hash一致を確認した。相互回答を送らず、両者終了後に主担当が統合した。同じSolなのでモデル/Provider多様性はない。

| 所見 | 独立担当 | 主担当判断 |
|---|---|---|
| URL表示B→hook既定Aの確定切替を保存しない | A・B | Act on。ただしconsumer表示scope連携が専有外。通常mailで失敗を保持し、親へ必要path/owner候補を返す。今回解消扱いにしない |
| 同hookのB→所属0→[A,B]で破棄済Bがmemoryから復活 | A・B | Act on。成功した候補不在の確認時にselectionRefも失効。実Session/HTTPの同hook probeで旧版B≠Aを再現し、修正後Aを確認 |
| adapter未activateの初回401＋一時Storage読取拒否で候補復活 | B | Act on。候補なしと読取不能を分け、本人scopeのdocument失効を保持。旧版garden-b≠undefinedのred、修正後8adapter試験、通常login画面でgetter/getItem各拒否と初回実401→再login→物理削除→reload Aを確認 |

最後の修正では、読取不能時に未知の別本人候補を無条件削除しない。同本人activateで読取が回復した場合だけ削除を再試行し、現在新本人の候補・epochを旧clearで変えない試験を追加した。既存offline-lifecycleの13試験を弱めず、追加分を含む関連30試験は通過した。

## 実行境界と証拠

初回turn_contextはAがline10/SHA256 `4625854dd67a5d3ef0ae349dbdc7748af879e06aa63de321e605b0e14e1945f5`、Bがline10/SHA256 `9811565c35a9ab9d3c3600155f49c87d77c4cc705e79db4d461011edd4452ff7`で、ともにgpt-6.1-sol/high。tool input全文を監査し、package内のread/search/hash以外の操作はない。OS強制read-only、暗号化されたprompt一致、内部推論深度は保証しない。

原本は `/private/tmp/hirano378-garden-retention-20261019/clean-review-{a,b}-1.md` と `clean-review-runtime-audit.json`。修正後の同2contextへの固定入力再レビューと最終turn照合は、回答を含まない別パッケージで実施し、結果を同ディレクトリの後続番号とfinal handoffへ記録する。本文は450a7dbへの初回独立レビューの記録であり、修正後の承認を先取りしない。

pnpm verifyの450a7db実行は、これらの製品修正が必要になったため所有process group61785をSIGINTしexit130。root575成功・API途中であり、全体合格ではない。中断原本は `verify-450a-interrupted.{json,log}`、最終実行とは分離する。
