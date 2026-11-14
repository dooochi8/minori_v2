# 現main限定の受入表

固定製品source `17e8a17a021d08a527d5086ec4854253194e68f7`。すべて合成データ、同じ使い捨てD1/R2と実Session。旧58ケースの再実行ではない。

| 群 | 有限の対象 | 期待 | 要件 / Test ID |
|---|---|---|---|
| entry | mail/seisaku/nurie/illust/youroku各1件 | ホームの正しい表示名、実href、専用h1と空入力。上部は/runs、下部とbrowser Backはホーム | REQ-APP-01 / T-APP-01、T-FEAT-01/02/03/04/06の入口部分 |
| disabled | minori AI 1件 | 準備中、disabled、aria-disabled、hrefなし。直接URLは未登録router画面。HTTP200 SPA fallbackは実HTTP404と区別 | REQ-APP-02 / T-APP-02、将来T-FEAT-05 |
| image | 画像準備1件 | ホームから到達、画像未選択・upload無効、ホームへ戻れる。画像送信しない | REQ-FILE-01 / T-FILE-01の入口部分 |
| guard | 5フォーム各1件 | 合成1項目入力、離脱dialog、初期focus、Escape閉鎖・入力とfocus保持、明示破棄でホーム | REQ-APP-03 / T-UI-01 |
| garden | home/5フォーム/image各1件 | 園A→非先頭園B→reload後もB。期待をAへ弱めない。既知保持問題はfailed/known-product-gap | REQ-ORG-02 / T-TENANT-01の入口部分 |
| keyboard | 5フォーム/image各1件 | ホームからTabだけでlinkへ到達しfocus-visible、Enterで遷移。disabledはtab sequence対象外 | REQ-APP-03 / T-UI-01 |
| layout | home/5フォーム/image × 375通常・320文字200% | 横溢れなし。homeは6入口・園select・home nav、他は入力・上部戻り・園select・home navの実DOM fragment中心がviewport内で他要素に隠れず到達可能。全文字の非遮蔽ではない。CSS倍率はOS Dynamic Typeではない | REQ-APP-03 / T-UI-01 |
| role-http | owner/admin/member/outsider/未認証各1件 | 実HTTPで管理APIが200/200/403/403/401。拒否bodyにメンバー一覧なし | REQ-ORG-03 / T-ROLE-01の限定範囲 |
| role-ui | member1件 | 通常5フォームと画像入口は利用可能。管理画面に権限alert、招待フォームなし | REQ-ORG-03 / T-ROLE-01の限定範囲 |
| session | 復元/logout/失効401各1件 | 実Cookie本人照合、reload復元。logout/同D1失効後の401直後のdocumentで旧本人・園・フォーム不在、その後の再訪でも不復活 | REQ-AUTH-01 / T-AUTH-01の限定範囲 |
| boundary | 終了時1件 | AI Run0、外部fetch/browser試行0、Provider無注入、port停止、D1匿名instanceと動画・source対応 | 今回の安全境界 |

外部Provider・課金・公開・実メール・生成/編集/保存の全面受入、遅延した旧実200の競合配送、実機/Safari/Edge/VoiceOverは未実施。園のloading/empty/failed全分岐や全Role×全操作を網羅したとは扱わない。HIRANO-460/481の本人ゲートは維持する。
