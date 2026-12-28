# minori AIの画像準備UI（HIRANO-377）

2026-10-01 JST。署名PUT adapterの上に、画像1枚を選び、明示アップロード→サーバーcompleteまで進む最小経路を追加する。画面は `/image-prep` にあり、ホームの区画「画像の準備」のリンク「画像を準備する」から入る（HIRANO-581で区画と説明を追加）。`/ai/unlimited` はチャット用に空けてあり、この画面は置かない。AI相談、検索、生成、課金、AIへのfile ID受渡しは含まない。メールの画像入力へ仕様を拡大しない。アップロードAPIの `feature_id` は従来どおり `unlimited` のままである。

関連要件: REQ-FILE-01、REQ-ORG-02、REQ-SAFE-01、REQ-PLAT-01。
Test ID: T-FILE-01、T-TENANT-01、T-SAFE-02、T-PLAT-01のWeb範囲。E2EはHIRANO-421で後続検証する。

## 操作と状態

UX判定: Clear（設計上）。画像選択→本人・園確認→初期化→PUT→completeだけを示す。未設定・失敗を完了へ読み替えない。

| Before | After | Why |
| --- | --- | --- |
| minori AIは準備中だけ | 画像準備へ進める。生成は準備中のまま | 作業できる範囲を分離する |
| ファイル選択の入口なし | 写真（JPEG）かPNG、選択だけでは送信しない（HIRANO-765 で写真を追加） | 外部送信を本人の明示操作に限定する |
| 失敗後の経路なし | 同じ操作の再試行と選び直しを区別 | 重複ファイル・再PUTを抑える |

画像の確認中（端末での変換を含む）／確認中／準備中／送信中／サーバー検証中／完了をlive regionで通知する。割合は計測していないため進捗率を作らない。固定文言のエラーのみ表示し、SDK例外・署名URLを画面・ログ・URLへ複製しない。拡縮アニメーションは追加せず、既存の暖色token、44px操作域、16px入力、キーボードfocus、狭幅折返しとreduced-motionを維持する。

サーバーが受けるPNGは現契約の一部形式（8-bit RGBA・非インターレース・IHDR/IDAT/IENDだけ・展開後40 MiBまで）のみ。クライアントの先頭header検査は補助であり、chunk/CRC/展開内容/hashの検証をcompleteから移さない。ファイル名の拡張子は選択時に `.png` へ付け替え、その名前をそのまま送信metadataにする。

### 写真（JPEG）を端末でPNGに作り直す（HIRANO-765、2026-12-26 本人決定）

iPhoneのカメラ写真（JPEG）とスクリーンショット（色の情報などのchunk入りPNG）はサーバーの形でないため、2026-12-26に本人の判断で「JPEG/HEIC変換・Canvas再エンコードは追加しない」をやめ、端末で作り直してから送る。サーバーの検査は変えない。

- 選べるのは中身がJPEGかPNGの画像だけ。先頭のバイトで判定し、MIMEは `image/jpeg`・`image/png`・空のどれか（食い違えば断る）。拡張子は問わない。iOSは写真ライブラリのHEICをJPEGに変換して渡す。元の画像は30 MiBまで。
- サーバーの形（構造・CRC・展開後の長さ・行のフィルタ番号まで）を満たす5 MiB以内のPNGは作り直さずに送る（透過の精度を落とさない）。それ以外は `<img>` に読み込んで `decode()` し、Canvasに描いて縮め、`getImageData` の画素から自前でIHDR・IDAT・IENDだけのPNGを書く（`apps/client/app/file-upload/png-encoder.ts`）。`<img>` を描く経路は Safari 13.1 以降と Chromium の両方で写真の向き（EXIF Orientation）を反映するので、`createImageBitmap` の `imageOrientation` には頼らない。Canvasの `toBlob` はブラウザがchunkを足すので使わない。画像ライブラリは入れない。
- 大きさは長辺2048pxから始め、5 MiBを超えたら1600・1280・1024・800・640pxの順に縮める。640pxは無圧縮でも5 MiBに収まるため、読めた写真は必ず送れる大きさになる。圧縮は `CompressionStream("deflate")` と5種類の行フィルタの使い分け、ないiOS 16.3以前はフィルタなしの無圧縮zlibで、5 MiBに収まらない段は計算で飛ばす。
- 書き出しは32行ごとに処理を譲るので、変換中も「処理を中止して選択を解除」と選び直しが効く。中止は次の区切りで止まり、読み込んだ画像を閉じる。Canvasへの描画と `getImageData` は1回ずつ同期で、CPUを20倍遅くした測定では中止の反映まで2〜4秒（今の drive は8倍）（通常の速さでは0.1〜0.2秒程度の見込み）。中止の判定は `signal.throwIfAborted`（Safari 15.4以降）でなく `platform/abort.ts` の `abortIfRequested` を使う。
- 画素だけを書き出すので、撮影日時・機種・位置情報などのEXIFは送らない。画面にも「撮影した日時や場所などの写真の情報は送りません」と出す。
- 読めない画像・HEICのまま届いた画像・中身と種類が食い違う画像は、理由を表示して送らない（黙って失敗しない）。
- 試験：`tests/image-prep-convert.test.mjs`（書き出したPNGが画素を保ちサーバーの `validatePng` を通る性質試験、段階的な縮小、そのまま送るか作り直すかの判定、断る理由、処理を譲る間隔と中止）と drive の `image-prep-camera-photo`（実Chromiumで向き・EXIF・送信本文、変換中の中止と選び直し）。iPhone実機（WebKit）での向きと所要時間は実機確認に残る。

## 境界と再送

- file、署名grant、初期化/completeの冪等キーは現在の選択のメモリだけに保持する。Storageや下書きへ入れない。
- 既存`fetchGardens`を再利用し、初期化前・PUT前・complete前に現在のCookie主体と園所属を再確認する。署名URLもR2 HTTPS origin・bucket形・本人/園/file IDのcanonical pathへ照合する。
- R2へのPUTはCookieなし、redirect拒否、referrerなし。Content-Typeは固定し、Content-Lengthは既知サイズFileからブラウザが生成する。実R2/CORSでの受入は未確認。
- 同じ選択の再試行は同じ初期化キーを使う。PUT成功後のcomplete応答喪失では、同じcompleteキーで検証だけ再試行し、PUTし直さない。自動再試行・自動新規file ID発行はしない。
- 園変更時は同期的に中止し、本人/園でkeyを分けた画面の破棄時にもAbortする。古い応答はsignalと世代番号で破棄し、遅い401で新しい画面のSessionを変更しない。
- abortはすでに送信済みのデータを取り消す保証ではない。画面にも「解除・中止はサーバー上の削除ではない」と表示する。保持30日、利用者削除、定期purgeの既存契約は変更しない。
- 画像はこの画面で再表示・AI添付されない。選び直しは新しい操作。画面離脱後の再送復元はしない。現在のUIは試験用準備段階であり、実データ運用の受入完了ではない。

## 検証と残確認

`tests/file-upload-client.test.mjs`は合成Fileと注入fetchによるclient境界試験。実PUT・実R2・ブラウザ操作・製品全体のE2Eではない。選択だけで送信しない、署名先scope、未設定503、再試行、完了応答喪失、主体/所属変更、中止/連打、サーバー拒否、容量と応答上限を検査する。新しい依存は不要。

2026-10-01のローカル検証: 新規10件と対象UI25件、root全275件成功。lint・typecheck・6 packages境界・Web build/Worker dry-run・diff check成功。Solによる独立レビューは対象8ファイルと関連境界を読み、P1/P2指摘なし。レビュー担当は検査を再実行していない。限定表示確認は[別記録](../verification/hirano377-upload-ui-20261001/README.md)に保存した。合成PNGを選ぶだけの3表示条件であり、アップロード操作やE2Eの合格ではない。

基点の署名PUTは[Draft PR #44](https://github.com/dooochi8/minori_v2/pull/44)。同PRのCI [36788608378](https://github.com/dooochi8/minori_v2/actions/runs/36788608378)は2026-10-01 08:08 JSTに完了し、523/523（root265/API243/DB15）と全ゲート成功。これはUI追加前の版であり、UI提出後CIとは分けて扱う。

後続HIRANO-421: 実ブラウザでホーム導線、未所属/園読取失敗、ファイル選択取消/同じ画像の再選択、送信前後の園変更、連打・離脱、遅い応答、空/偽装/期限切れ、エラー後retry、3テーマ・320px・200%文字・Tab/Enter/focusをまとめて確認する。実R2の署名・CORS・95%以上、実機・VoiceOverは別Gate。ローカル単体成功をこれらの合格にしない。
