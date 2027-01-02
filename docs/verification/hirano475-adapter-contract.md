# HIRANO-475 Gemini画像Adapterの接続契約

2026-10-17 JST。対象要件はCore 6のnurie・illust、T-FEAT-03・04。実Provider呼出、実費、デプロイ、公開は未承認・未実施。両機能は`runnable:false`であり、HIRANO-475全体の完了記録ではない。

## 公式仕様と採用範囲

2026-10-17 JSTに次の一次資料を確認した。APIの実応答を取得した記録ではない。

| 出典 | このAdapterが使う契約 |
| --- | --- |
| [GenerateContent API](https://ai.google.dev/api/generate-content) | POST `https://generativelanguage.googleapis.com/v1beta/models/{modelId}:generateContent`。`contents`のtext part、`generationConfig`、`candidates[].content.parts[].inlineData`、`finishReason`、`promptFeedback.blockReason` |
| [ImageConfig](https://ai.google.dev/api/generate-content#v1beta.ImageConfig) | `aspectRatio: "1:1"`、`imageSize: "1K"`。独自のpixel数をリクエストへ送らない |
| [画像生成のGenerateContentガイド](https://ai.google.dev/gemini-api/docs/generate-content/image-generation?hl=en) | Gemini 3.1 Flash ImageとGemini 3 Pro Imageの1:1・1Kは1024×1024。1K画像の出力トークンは1120。thought画像と最終画像を区別する |
| [APIキー](https://ai.google.dev/gemini-api/docs/api-key) | APIキーは`x-goog-api-key`ヘッダーで送る。クライアントやGitへ保存しない |
| [障害時の扱い](https://ai.google.dev/gemini-api/docs/troubleshooting) | 429は制限、5xxやtimeoutは一時的障害の候補。ただしこのアプリでは再送時の二重実行を避けるため、受理不明を保持する |
| [公式JavaScript SDKのImageConfig](https://googleapis.github.io/js-genai/release_docs/interfaces/types.ImageConfig.html) | SDKにも画像設定がある。単一POSTと明示的な再送禁止には標準fetchで足りるため追加依存なし |

公式ガイドは現在GenerateContentをLegacyと記載している。ここではAPI referenceに残る`imageConfig`形式を対象にし、Interactions APIや`responseFormat`への移行は含めない。PNGのみを受け入れ、JPEGやURIをPNGに偽装しない。実モデルがPNGを返す保証、モデルの提供状況、生成品質は実API評価まで未確認。

## 公開する型と責務

`apps/api/src/domain/ai/provider-adapter.ts`から`createGeminiImageAdapter`、`GeminiImageAdapterOptions`、`GeminiImageAdapter`をimportできる。

```ts
const provider = createGeminiImageAdapter({
  apiKey: organizationApiKey,
  modelId: approvedImageModel,
  fetch: approvedTransport,
  timeoutMs: approvedDeadlineMs,
});
const result = await provider.execute(request, cancellationSignal);
```

必須設定はキー、modelId、通信、期限。キーは園が登録したものを開いた値（型`ProviderApiKey`、ADR-054）だけを受け取る。環境変数やglobal fetchを自動取得しない。modelIdの許可集合は`gemini-3.1-flash-image`と`gemini-3-pro-image`であり、どちらも本番の既定には選択しない。期限は1〜300000ms。生成時の無効設定は値を含まない固定エラーで拒否する。

`executeNurie`と`executeIllust`へProviderAdapterとして注入できる。両実行関数はRun単位のAbortSignalを第2引数へ渡し、試行回数と形式検査済みのproviderRequestIdもRun境界で保持する。JSON本文から受領済みのIDはPNG検査の例外・期限切れ・中断でも受理不明の結果へ残し、本文や不正なIDは複製しない。

`request.input`を改変せず単一text partへ送り、呼出元の`maxOutputTokens`をそのまま使う。runId、attemptNumberはProviderへ送信しない。安全設定の緩和、拒否後の言い換え、再試行、fallback、検索、参照画像、児童本人再現の経路は追加しない。

設計Aは専用factory、設計Bは既存factoryのdiscriminated config拡張だった。Aを採用し、既定factoryの非通信を既存テストのまま保つ。Bの内部応答decode分離は採用した。外部にtransport用の中間結果型を増やす必要はない。Model the Domain原則に沿い、最終状態は既存の判別unionに集約する。

## 結果と失敗の対応

| 観察結果 | ProviderResult |
| --- | --- |
| STOP、最終PNG1枚、既存parserに合格、1024×1024 | `succeeded`、生Base64、`delivery: complete` |
| STOPで`parts`はあるが最終画像なし、またはNO_IMAGE | `repairable_failure / empty_output` |
| 既知のprompt block・安全性・recitation・language等の拒否 | `refused / provider_refusal`。同居した画像は渡さない |
| HTTP 400・401・402・403・404 | `permanent_failure`。本文の決まった項目だけを読み、キー無効・権限・支払い・モデルなし・入力の誤りに分ける（[ADR-054](../requirements/v0.7/02-architecture-decisions/ADR-054-organization-ai-keys.md) の「事業者の失敗の扱い」）。本文を5秒で読み切れない・形が違うときは番号だけで分ける |
| HTTP 429 | `repairable_failure / temporary_failure`。分単位の制限と日次の割当切れを見分けられないので、永久のquota枯渇と断定しない。分けるかは HIRANO-610 で実応答の本文を見て決める |
| 上の400〜404と429、送信前に断った不正な入力 | 結果に`uncharged`を付ける。台帳はこの印があるときだけ原価を0円にする（HIRANO-812） |
| HTTP 408・504、自前の期限切れ | `acceptance_unknown / provider_timeout` |
| 通信例外、本文接続断、外部中断、その他HTTP状態 | `acceptance_unknown / provider_execution_state_unknown` |
| 不正JSON・UTF-8・形状、STOPで`content`か`parts`がない応答、未知finish reason、複数画像、非PNG、サイズ不一致、応答上限超過 | `acceptance_unknown / provider_result_invalid` |

形状不明をemptyや既知不受理にしない。MAX_TOKENSやCONTINUATIONは完了と見なさない。画像dataとtextを同一partに含む矛盾も拒否する。Providerの説明文、エラー本文、思考、キー、元入力は結果へ複製しない。PR118の統合版では形式を検査したresponseIdだけをproviderRequestIdとして保存経路へ渡し、Provider応答の本文は複製しない。ログ出力はない。

送信先は固定originで、リダイレクトを拒否する。入力はUTF-8で64KiB、応答は本文読取中にも8MiBを上限とする。画像は既存parserの5MiB上限を使用する。期限はfetch、本文読取、非同期PNG検査まで覆い、中断時には本文読取をキャンセルする。`performance.now()`で読取中と結果確定時にも期限を照合する。Nodeの検証では、タイマーが未実行でも時計が期限を超えた成功を返さない。遅れて届いた応答は破棄する。

[Cloudflareの時計仕様](https://developers.cloudflare.com/workers/runtime-apis/performance/)では、デプロイされたWorkersの時計はI/O後にしか進まない。このAdapterは同期CPU処理を強制停止する仕組みではなく、本番Workerでの厳密な実時間上限は未検証。本文と画像のサイズ上限を維持し、実接続PRでWorkerのCPU制限と中断経路を確認する。

## PNG検査とPR114の境界

Adapterは公開済みの`parseNurieOutput`の完了を待ってPNGを検査し、寸法を照合する。PNG検査の例外も`provider_result_invalid`へ正規化する。Illustの既存parserも同じ画像契約を持つ。CRCやPNG chunkの検査を再実装しない。合成FixtureのPNG生成は試験専用であり、入力検査コードではない。

main `f851e77d6b608f4ae1b0fba8ee57699a88e19489`を通常mergeし、PR114の共通PNG検査を取り込んだ。Adapterは共通検査へ委譲し、CRCが正しくても壊れた圧縮データを成功にしない。安全なArtifact保存と公開は後続の接続対象である。

## PR117から後続へ残した接続条件

1. Run受付・実行経路でnurie/illustを明示的に選び、承認済みのmodel・鍵・通信・期限を注入する。既定factoryは閉じたまま維持する。
2. 現行Nurie/Illustの1024トークン上限は、公式の1K画像1120トークンを下回る。modelの思考・text出力も含む上限と費用を見積もり、実行関数・予約予算・精算の同じ契約へ反映する。このAdapterは上限を黙って増やさない。モック互換性は現行上限で実API生成できる証拠ではない。
3. 取り込み済みの共通PNG検査を通過したPNGをR2へ保存する。`acceptance_unknown`は再送・解放せず照合対象に保つ。成功時だけ1画像クレジットを確定する。
4. 保存・表示・ダウンロード・再生成を別Runとして画面から通す。中断signalを既存実行関数から引き渡す接続も必要。
5. Manifestの`imageOutput`はPNG1枚、1:1、1K、1024×1024を記録した。本番model policyとrunnableの判断は未実施。費用承認後の実API評価、画質、保育用途の安全性、実モデル提供状況を確認してから公開判断する。

## PR118のmain統合版

main `a826d53c964a8c76710c1c7b4935caab57a1dd08`（PR117の固定head `f2adacb47a018732065f99e899f23bf43e6d9944`と同一tree）を通常mergeした。非同期PNG検査・検査例外の正規化・期限/中断回帰を保持し、PR118のrequest ID・試行回数・AbortSignalと共有画像policyを維持する。出力上限は共有policyの4096であるが、実モデルの思考/画像を含む費用と生成可否を実APIで確認した証拠ではない。現在の保存・受付契約は[共通画像Run・保存契約](hirano475-image-integration-contract.md)を参照する。
