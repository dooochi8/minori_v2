## 目的と判定

HIRANO-421。固定main `17e8a17a021d08a527d5086ec4854253194e68f7` のCore6入口・園・Sessionを限定E2Eで実測し、検査資産と未達を残す。**50件中39成功・11失敗、exit1。製品全体は未合格。** 製品修正・リリース・マージの依頼ではない。

## 変更

- `docs/verification/hirano421-main-20261019/**` だけに有限ケース、起動fixture、実HTTP/実ブラウザrunner、結果・判断・レビュー記録を追加。apps/packages/認証/共通依存/schema/migration/root設定の差分なし。
- default createApp、built Web、正式migration21本、使い捨てD1/R2、合成4user/2園と実Cookieを接続。メールだけmemory注入。AIサービス/Provider無注入、生成・uploadゼロ。
- 5入力画面と画像準備、disabled minori AI、戻り・離脱guard・keyboard、園B選択/reload、Session、logout/実401、Role、375px通常/320px CSS文字200%を実操作。
- build成功receiptと276実行/配信成果物の前後hash一致、同D1、動画、終了cleanupを対応付ける。

## 検証

- 最終実測はcode `adc6f9967f6abb616927e9cebef6519adf2aaf13` のintegration-05。原本SHA256 `4d83d7228430b225366bd31f19a72cfa8c3b6ccb5974b03e6e9f9b48cf34e58c`。39pass/11failを維持。
- 独立Sol 6.1/high 2レビューで3種の検査warningを補強。修正後の同code/同原本を再レビューし両者critical0/warning0/nit0。モデル多様性、OS強制read-only、内部推論深度の保証ではない。
- ローカル `pnpm verify` はf3102b0でexit0。lint・境界・型・root563/API364/DB15の計942試験・Web build・Worker dry-runが成功。後続は説明文書だけで、実測した検査codeは不変。自然CIは最終push後に別途読戻し、未実施/失敗を成功へ読み替えない。
- 実測のD1は `241820d4-7bf4-4ee9-95e9-bb9c0d455e8f`。前後user4/org2/member4/session4/aiRun0。終了時portClosed=true、Miniflare dispose=true、cleanupErrors空。Node global fetch/専用browser routeで外部試行0。OS全体の通信監査ではない。

## 残る11失敗

- home/5フォーム/imageの7経路で、非先頭園B選択後にreloadすると園Aへ戻る。既知の共通query保持gapとして同Issueへ記録し、重複起票・専有外修正はしない。
- 320px CSS文字200%でmail 8px、seisaku 40px、illust 13px、youroku 58pxの横溢れ。原本の分類はunclassifiedを保全し、DOM実測の未達として報告。
- 初期selector、scroll、inline fragmentのfixture誤判定は旧原本を残して訂正。製品の失敗期待を弱めていない。

## 画面・成果物

製品UIの変更なし。専用headless動画2本、スクリーンショット、生log、review原文、CI/Linear原本、最終hash/size manifestは専用WTのGit外へ保全する。動画はowner 51.36秒、member 9.72秒、VP8 640×960。ファイルhash・metadata照合であり、全時間再生・PR動画添付は未実施。動画をGit/APIへuploadしない。

検査手順はREADME.md、ケースはcases.md、詳細結果はRESULTS.md、独立レビューはREVIEW.md、判断履歴はdecisions.tsvを参照。

## 未実施とゲート

実Provider・実費・実メール・本番・実機・Safari/Edge/VoiceOver・OS文字倍率・旧実200の遅延競合配送、生成/編集/保存/Version/ShareSnapshotの総合フロー、Phase0全体の受入は未実施。SPA fallbackのHTTP200/router404、React418のfixture境界を区別する。production runnable=false、HIRANO-460/481の本人ゲートを維持。Linear全体Done、merge、retarget、close、force、rebase、auto/queue、deployは行わない。
