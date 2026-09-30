# HIRANO-377 画像準備UIの限定表示確認

2026-10-01 08:00 JST。署名PUTの `754225efb64c709d81ea4aa463175d2361a1efa4` を基点に、`codex/HIRANO-377-image-upload-ui` のUI差分を確認した。製品E2Eの受入結果ではない。

## 実行環境と境界

ローカルのWeb build、正式migrationを適用した使い捨てMiniflare D1/R2、合成ユーザー・園・Session、既存Playwright/Chromeを使用した。`/ai/unlimited` を開き、合成1px PNGを選択した状態だけを撮影した。画像アップロードのボタンは押していない。

外部originとアップロードAPIをブラウザ側で遮断し、外部リクエスト試行0、upload/completeリクエスト試行0を確認した。実R2・実ユーザー画像・AI・課金は使っていない。終了後はfixtureとブラウザを停止し、5481ポートのLISTENなしを確認した。

| 条件 | 横幅 / scrollWidth | page error | 画像 |
| --- | --- | --- | --- |
| desktop / light / 1280px | 1280 / 1280 | 0 | [desktop-light.png](desktop-light.png) |
| mobile / dark / 375px | 375 / 375 | 0 | [mobile-dark.png](mobile-dark.png) |
| small / light / 320px / root文字200% | 320 / 320 | 0 | [small-enlarged.png](small-enlarged.png) |

3枚を目視し、画像選択情報・明示送信ボタン・注意書きが表示され、横方向の切れがないことを確認した。full-page画像中の固定ナビは撮影時viewport下端の位置であり、ページ末尾の位置ではない。200%条件はCSS root文字サイズであり、OS Dynamic Typeの代替証跡ではない。

## その他のローカル検証

- 新しいclient境界テスト: 10/10成功。注入fetchと合成Fileを使い、実HTTP PUTは行わない。
- 既存UIテストを含む対象実行: 25/25成功。
- rootテスト全体: 275/275成功、fail / skip / cancelled 0。
- lint、typecheck、6 packagesの依存境界、Web build / Worker dry-run、diff check: 成功。deployなし。
- Sol独立レビュー: 指定8ファイルと本人・園・署名URL等の関連境界を読取り、P1/P2指摘なし。追加テスト・実PUT・E2Eや親のチェック再実行はしていない。

API/DBの変更は署名PUT提出版と同一。前日API243 / DB15成功を参照したが、今回のroot275と合算して単一実行の全件成功とは扱わない。提出後のCI結果はPRとLinearに別途記録する。

## 未確認

ホームからの操作全体、成功/失敗/再試行のブラウザ実操作、園・本人切替と送信の競合、キーボード/VoiceOver、systemテーマ、Safari/Edge/実機、実R2の署名・CORS・ブラウザContent-Lengthは未確認。E2EはHIRANO-421で後からまとめて行う。

表示確認に使ったローカルharnessとJSONは作業worktreeに保持し、既存の未追跡fixture/証跡とともに本PRの対象外とした。PRにはこの要約と合成データだけの3画像を含める。

関連: REQ-FILE-01、REQ-ORG-02、REQ-SAFE-01、REQ-PLAT-01 / T-FILE-01、T-TENANT-01、T-SAFE-02、T-PLAT-01の限定Web範囲。各要件・Test ID全体の合格ではない。
