# HIRANO-475 画像Run統合の検証

2026-10-17 JST。ローカル検証・モック画像、実API未使用。

## 対象と依存

[PR #118](https://github.com/dooochi8/minori_v2/pull/118)。最終コードは `64af9042edfd17b7050fa7b1c5dc5d4e8ed86515`。以後の検証文書だけの変更では、同じコード・設定・入力・環境に対応する動作証拠を再利用する。

- base: AdapterのPR #117、`a70a820d73908ac367cc09b3500ab555f34d4c0c`。
- PNG厳密検査: 未マージPR #114、`cab3d56e29569e0dc89fccadc75a7b9187ab7b9d` を通常マージ。mainへの取り込み前に依存整理が必要。
- PR #115は取り込んでいない。HIRANO-476のIllust UIには変更を加えていない。
- 共通HTTP・保存・clientの仕様は[画像接続契約](./hirano475-image-integration-contract.md)を参照。

## 実装と動作の確認

共通Run受付、D1 outbox、注入したGemini Adapter、厳密PNG検査、非公開R2、D1 Artifact、1画像クレジット確定、認可付き表示・ダウンロードを接続した。ぬりえ画面は入力確認、生成、自動保存、再読込による復元、別Runの再生成へ進む。

R2/D1の応答喪失では保存receiptとRunを再取得し、既存画像の上書きと二重消費を防ぐ。D1確定前のR2画像もdurable staging receiptで追跡し、回収時にはArtifact参照とhash・MIME・サイズを照合する。通常Manifestは利用不可、通常createAppの画像受付は503のまま。

- 初回ローカルHTTP fixtureは、実ループバックHTTP、実Better Auth、使い捨てD1/R2と合成Gemini通信を使用。正常画像、別Run再生成、拒否、空、不明、同key replay、別本人403を確認。正常2件で消費2、Artifact2件、合成Provider通信5件。実Providerへの通信ではない。
- 共通clientのnative fetch呼出がreceiverを持つことでunknownになる不具合を、普通の関数でthisを検査する試験で再現した。修正前はaccepted期待に対してunknown、修正後は関連17件、client型検査、Web buildが成功。後述の最終版ブラウザー動画でも正常受付・保存を確認した。
- 未確定outcome、cancelled/reconciliation_pendingの親を再生成受付できる問題を修正。通常POST・alias・競合の修正前失敗を確認し、修正後は対象11件とAPI型検査・lintが成功した。
- fixtureの処理中に届いた受付通知を取りこぼす問題を修正し、dispatch要求をdrainする。最終版5476で先行Runのrunningを確認して次を受付し、両Runがsucceeded、各画像1クレジット、D1/R2のhash一致へ到達した。Runは `e56addcc-c4b1-4f12-a2a5-91c6c6b7337a` と `28ebb701-bccb-430d-b155-92f1900c315f`。

## 必須検査

初回統合 `fb699e5bb98c9ca2d323f878555b50d0e4e2f39c` の `pnpm verify` は824件、exit 0。これは最終版の代用にはしない。

最終検査の初回実行ではAPIで17件失敗し、次の3分類を修正した。

1. 古いmigration fixtureへ0018を追加し、再生成fingerprint列を含める。
2. workerdが拒否する数値named exportを除去する。
3. AI受付の128KiB上限に合わせ、旧4KiB期待のwire境界試験を更新する。

修正後の `pnpm verify` はexit 0。root469、API360、DB15の計844テストが成功し、失敗・中断・skipは0。lint・境界検査・型検査・Web/API build（dry-run）も成功した。開始版は `d48bd7182d0d95a3d82293d8ddd9a9b19ae05ed0`、その後の `64af904` はローカルfixtureだけの同時受付修正で、製品コード・root/API/DB試験は同一。追加fixtureのlint・構文検査・実同時受付も成功し、最終コードCIでは `64af904` 全体を検査した。

- ローカルlog: `tmp/hirano475-integration/verify-final2.log`。
- [最終コードCI](https://github.com/dooochi8/minori_v2/actions/runs/39007804320): `64af904` を対象にsuccess。root469、API360、DB15の計844件が成功し、失敗・中断・skipは0。lint・境界検査・型検査・Web/API buildも成功。
- 記録のみの最終commitに対するCIは[PR checks](https://github.com/dooochi8/minori_v2/pull/118/checks)で確認し、最終headと終了結果をPR本文・Linear終了コメントへ記録する。

## 独立レビュー

同じ入力・受入条件を独立した2名が読み取り限定で確認し、相互の回答は全員完了まで共有していない。不変部分の証拠を再利用し、追加差分も両名が確認した。最終コード `64af904` は両名とも指摘0件、残指摘0件。レビュー担当自身による実行・実Provider確認ではない。

| 検出した問題 | 判断と確認 |
|---|---|
| 再生成拒否後のボタンが有効だが無反応 | 操作状態とhook guardを一致させた |
| D1確定前のR2画像が追跡できない | durable staging receipt、照合・回収境界を追加 |
| 長い日本語・絵文字のHTTP上限が契約と不一致 | AI用wire上限を入力契約に揃えた |
| 親入力期限後の同key再生成replayが失敗 | 既存receiptを先に解決する |
| 親入力消失時の新規受付が文書の410と不一致 | 410を分離した |
| 未確定・照合待ちの親を受付できる | 事前判定と原子SQL guardを一致させた |
| fixture処理中の次の受付がqueuedに残る | 要求通知を保持し処理後に再走査する |

コメント監査で冗長説明5行・4箇所を削除し、外部R2/D1の応答喪失の理由、公開API契約、migration区切りを保持した。設計比較ではJSON再利用案が採点上優勢だったが、親はfile FK・Run一意性・DB原子境界を優先して独立Artifact表を選択した。

最終レビュー2名と親条件修正担当の実起動turn_contextを照合し、全員 `gpt-6.1-sol / xhigh` を確認した。設計・初回実装・レビュー・コメント監査も同設定を照合済み。要求推論量の記録であり、内部推論深度を観測した主張ではない。native explorerのOS強制read-onlyは保証していない。

## 連続動画と保存画像

専用Playwright BrowserContextのrecordVideoで、実アプリ画面の「入力 → 個人情報確認 → 生成 → D1/R2へ自動保存 → 再読込 → 同じ保存画像 → PNGダウンロード」を39.52秒連続収録した。静止画連結ではなく、音声・OS全画面・他ウィンドウの収録はない。製品APIをpage.routeで置換せず、注入したGeminiの合成fetchだけを使用した。外部originへのブラウザー通信は遮断した。

合成PNGは白一色の1024×1024。保存・表示経路の検証であり、線画の内容・年齢別品質は確認していない。

| 項目 | 実測 |
|---|---|
| コード | `64af9042edfd17b7050fa7b1c5dc5d4e8ed86515` |
| Run | `385f73d5-5473-41a0-89ec-6f6bb2381027` |
| Artifact | `artifact:385f73d5-5473-41a0-89ec-6f6bb2381027` |
| File | `generated:385f73d5-5473-41a0-89ec-6f6bb2381027` |
| 保存・download | 5,331 bytes、PNG、1024×1024、画像表示complete=true |
| 画像SHA-256 | `14b6aface443f0a41907ba4fb64a06ec593c0c7792f614333613ddfe0173423b` |
| 精算 | settled、画像消費1 |
| 再読込 | Runとfile URL、表示サイズが前後で一致 |
| 動画SHA-256 | `f321206667ee7803ac21836a756689799e36d8b49703dd6c0d72cb4d911c8c83` |
| 再生 | duration 39.52、currentTime 1.53295、readyState 4、paused false、1280×900、error null |

D1に保存したhash・サイズ、R2から再取得したバイト列、実ブラウザーのdownloadが一致する。動画原本と出力はコピーで、hashが同一。

- 原本: `/private/tmp/hirano475-video/nurie-2026-10-17T05-52-22.493Z/raw/page@35da600795066e18b86c411d701e82c5.webm`
- 出力: `/private/tmp/hirano475-video/nurie-2026-10-17T05-52-22.493Z/nurie-continuous.webm`
- ユーザー向け保存: `/Users/norihitohirano/.codex/visualizations/2026/10/17/01a147fe-5e26-7f33-b2aa-38c33c7d54c2/nurie-continuous.webm`
- 証跡JSON: `/Users/norihitohirano/.codex/visualizations/2026/10/17/01a147fe-5e26-7f33-b2aa-38c33c7d54c2/nurie-video-evidence.json`
- 取得PNG: `/Users/norihitohirano/.codex/visualizations/2026/10/17/01a147fe-5e26-7f33-b2aa-38c33c7d54c2/nurie-downloaded.png`
- 最終画面: `/Users/norihitohirano/.codex/visualizations/2026/10/17/01a147fe-5e26-7f33-b2aa-38c33c7d54c2/nurie-final-saved.png`
- 再生用MP4: `/Users/norihitohirano/.codex/visualizations/2026/10/17/01a147fe-5e26-7f33-b2aa-38c33c7d54c2/nurie-continuous.mp4`。親がWebMからH264/yuv420pへ変換し、切断・連結なし。自分でもffprobeで双方988フレーム・39.52秒・1280×900を確認した。MP4は864,055 bytes、SHA-256 `c4215742b67b4f3bdbd408f4a798f332cab52b8c1a37a6ffe6b4f715bc3e27ba`。
- PR動画添付: 添付操作中。Macロックでnative選択が止まっている。`docs/development.md` の動画Git禁止を維持し、保存済みローカル動画とPR添付未完了を区別する。

### 録画方法の試行履歴

macOS画面収録権限は再試行後もfalseで、QuickTime/Screenshotとwindow指定screencaptureでは録画できなかった。Chromeウィンドウ一覧取得は自動承認レビューに当初拒否され、人から明示許可を得た後にのみ再実行した。OS権限は変更していない。この方法の失敗は、上記専用BrowserContextでの成功と区別する。

## 未実施と確認待ち

実Gemini通信、線画・年齢別の実画像品質、実消費量・料金、本番worker/maintenance配備、本番の自動回収、Manifestの本番runnable化、公開判断は未実施。今回のローカル注入設定は本番公開ではない。

[HIRANO-475](https://linear.app/dooochi/issue/HIRANO-475)の終了記録は、PR最終head・CI・動画添付状況・残条件を関連付け、人の確認待ちのIn Reviewとする。Doneや本番完了にはしない。
