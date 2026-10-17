# HIRANO-475 共通画像Run・保存契約

更新: 2026-10-17 JST。HIRANO-476向けの共通境界。実Provider・本番公開は未実施。

## 依存と所有

- 現在のmain基準: `a826d53c964a8c76710c1c7b4935caab57a1dd08`。PR117最終Adapter `f2adacb47a018732065f99e899f23bf43e6d9944`と同一treeで、PR114の非同期PNG厳密検査もmainへ取り込み済み。
- PR118の通常main merge: `03f9ebf53c88eb4d3ba243c625ff14e24286d66e`（parents: 旧118 `7acc112302d316a75944f0bcdd64e12afe3e1a3d` / main `a826d53`）。旧依存a70a820とPR114 cab3d56eのbranch内merge 5f066569は履歴上の境界として保持する。
- PR115のテキスト編集経路は依存しない。
- 本担当: API/domain/DB/画像契約、`image-generation/`、`ai-results/`、Nurie。
- HIRANO-476: `illust-compose/`、`routes/illust.tsx`。本担当は編集しない。

## HTTP

認証Cookie、現在の園・本人・所属、trusted originを検査する。公開R2 URLやbase64は返さない。

```http
POST /api/v1/organizations/:organizationId/ai-runs
Idempotency-Key: <新しい操作ごとのUUID>
Content-Type: application/json

{"feature_id":"nurie","input":{"theme":"はな","target_age":"3〜4歳"},"file_ids":[]}
```

Illust入力は `{"content":"内容","style":"画風"}`。再生成は同じ受付へ `parent_run_id` を加え、別Idempotency-Keyを使う。同一親・同一payload・同一keyの再送は同じ新Runへ戻す。親は同じ本人・園・featureの終端Runで、outcomeが確定しているものに限る。非成功の照合待ちは拒否し、成功画像の原価照合待ちは許可する。事前判定とD1内guardで同じ条件を検査する。

`POST /api/v1/ai-runs/:runId/regenerations` も同じ受付へ接続する。bodyは `{}` または `{"input_override":{...}}`。新規keyでoverride省略時は保持期限内の親入力を使い、入力消失は410。同一key・同一alias本文は親入力の期限切れ・物理削除後も既存receiptを返す。親IDとalias本文のSHA-256を保存し、同じkeyの別本文は409。親の認可・園・feature・確定状態を再検査し、202の `parent_run_id` に親Runを返す。

202は既存receipt (`run_id`, `parent_run_id`, `status`, `settlement_status`等)。受付結果不明を新keyで自動再送しない。

`GET /api/v1/ai-runs/:runId` の `result` は既存テキスト `{reference,content}`、画像は次のunion。

```json
{"reference":"artifact:<runId>","kind":"image","file_id":"generated:<runId>","content_type":"image/png","width":1024,"height":1024,"byte_length":5331}
```

`artifact_ids` は画像のreferenceを1件持つ。上記ID・サイズは例。実値はreceiptを読む。画像成果は `status:succeeded` かつ `settlement_status:settled|reconciliation_pending` で配信する。原価照合待ちを画像失敗に読み替えない。

- `outcome`: `completed | refused | empty | failed | cancelled`。実行状態不明はoutcome:nullと照合待ちで表現する。
- 表示: `GET /api/v1/files/:fileId/content`。
- ダウンロード: 同じURLの `?download=1`。認可、保持期限、R2 receiptを再検査。`no-store` とattachmentを返す。
- GET `/api/v1/features` の `available` で実行可否を読む。欠損・不正・falseは実行不可。

## 共通client

```ts
useImageGeneration({ featureId: 'nurie' | 'illust', organizationId, userId, onUnauthorized? })
// availability, state, busy, runId, action, submit(input), regenerate(input), refresh(), refreshAvailability()
SavedImageResult({ result, label? })
```

場所は `apps/client/app/image-generation/{model,hooks,components}`。画像結果のclient型は `AiRunImageResult` (`fileId/contentType/byteLength`のcamelCase)。`action` は `submit | regenerate | null` で、ボタンと送信の可否を揃える。親Runがある受付エラーでは入力を保持して状態再確認へ案内し、確認後に再生成を再開する。URLへ保持するのは`runId`と`organizationId`のペアだけ。画像routeは`selectImageRunGarden(gardens.state, searchParams)`（`image-generation/model`）で、取得済みの本人所属一覧にある園だけを選択する。手動園切替では両パラメータを削除し、本人/園のkey変更で旧入力・Run・画像を除去する。園IDは認可の代わりにせず、共通hookはURLの園と現在園が一致する時だけRun詳細を取得する。園IDの無い旧URLは復元せず、AI結果履歴へ案内する。Run詳細の園不一致は結果を拒否してエラーを保ち、401の場合だけSessionを再確認する（不一致URLでの再取得ループを避ける）。履歴APIの本人不一致時の認証再確認は維持する。入力・画像・CookieをlocalStorageやURLへ保存しない。二重タップと受付不明は同期gateで重複実行を防ぐ。

## 保存の判断

比較した案は、`ai_run_results`へのversion付き画像JSON保存と、独立Artifact表。前者は既存TTL/reconcileを再利用しやすい。今回はArtifactのfile FK・Run一意性・型をDBに持つ後者を採用する。既存text結果はそのまま保持し、画像側にも認可・期限・reconcile guardを実装する。

R2保存前に `ai_generated_image_staging` へ対象key・hash・サイズ・期限を記録する。R2のcreate-only保存後、readyのprivate_files、Artifact、stagingのpublished化、Run/Attempt/outbox、画像1クレジットの確定を同じD1 batchへ入れる。D1 commit後の応答喪失の可能性がある場合、R2を削除しない。失敗・拒否・空は利用者枠を返し、実原価不明は0にしない。汎用Draft/Version/Shareや本番worker配備の完了は意味しない。

`createFileMaintenanceService({database,bucket}).cleanupGeneratedImages({now?,limit?,cursor?})` は期限切れの未公開画像を1〜100件ずつ回収する。Artifactがある画像は削除せずpublishedへ戻す。未公開画像はleaseと状態を検査して確保し、R2のhash・MIME・サイズが一致するものだけ削除する。purgingは60秒後に再試行でき、purgedのtombstoneを残して遅れて現れたR2画像も次の走査で照合する。nextCursorがnullで1巡終了、新しい走査はcursor省略。通常の公開画像TTL・削除と、本番の定期実行配備は別途扱う。

独立cross-judgeは変更負担を重視してJSON案11点、独立表9点を推奨した。主担当はfile FKと画像ArtifactのDB整合を優先して独立表を継続し、削除後照合の懸念はnullable参照とON DELETE SET NULLで対処した。設計の合意とは扱わず、この判断差を残す。

## 上限と予約見積もり

AI受付本文は128KiB、auth本文は従来の4KiB。image canonical promptは64KiB、textは16KiB。入力文字数はUnicode code pointで数え、エスケープされたJSONもwire上限内で検査する。

`IMAGE_GENERATION_POLICY` は1K画像1枚、`gemini-3.1-flash-image`、出力上限4,096。公式の1K画像目安1,120に対し、残り2,976はtext/thinkingの余裕。ただし実品質・実消費量の検証は未実施。

2026-10-17に[公式価格](https://ai.google.dev/gemini-api/docs/pricing.md)と[モデル仕様](https://ai.google.dev/gemini-api/docs/models/gemini-3.1-flash-image)を確認した。Standardは100万tokensあたりinput $0.50、text/thinking $3、image $60。モデルのinput上限131,072、output上限32,768の範囲内で設定する。

`imageGenerationReservationUsdMicros()` はinput上限全体と4,096出力全部を最高のimage単価で見積もり、311,296 USD micros（$0.311296）。1 USD=150円という**ローカル確認だけの仮定**なら46,694,400 JPY micros。為替・価格版を実原価と混同しない。実原価は別台帳へ記録し、未取得なら照合待ち。価格見積もり・上限修正は人の費用承認ではない。

本番Manifestは全機能`runnable:false`/Provider pendingのまま。通常`createApp()`は画像受付503を維持する。検証用画像設定はproduction buildから参照しないローカルfixtureへ注入する。

## ローカルfixture

```sh
pnpm build
node apps/api/tests/helpers/hirano475-image-preview.mjs --check
node apps/api/tests/helpers/hirano475-image-preview.mjs
```

`http://127.0.0.1:5475/_preview`。他担当と競合する場合は `--port=5476` のようにloopbackポートを分離する。使い捨てMiniflare D1/R2・実ローカル認証・注入した合成Gemini通信だけを使う。owner@example.test / local-only-preview-password。合成パスワード・架空の園/利用者のみで、実メールや実費は発生しない。終了時にDB/R2を破棄する。ブラウザ再読込は同一プロセス内の保存結果を再取得する。

失敗確認テーマは `fixture-refused` / `fixture-empty` / `fixture-unknown`。合成PNGの画質・生成品質は確認対象外。実Providerの品質・費用・本番配備・人の公開判断は未達として残す。

dispatch後はRun/Artifact/file ID、DBのSHA-256、R2を再取得したSHA-256、bytes、消費画像枠を標準出力へ記録する。入力本文、Cookie、認証キーは記録しない。動画・画面の説明は「ローカル検証・モック画像、実API未使用」とする。

ブラウザーで利用枠の受付拒否を確認する場合だけ `--two-image-limit` を付け、架空ユーザーの枠を2枚にする。2枚成功後の再生成が拒否され、入力保持・無効ボタン・状態再確認の導線を確認できる。`--check` は既定の100枚枠で実施する。

実測と未達は[統合検証記録](./hirano475-image-integration.md)に記載する。
