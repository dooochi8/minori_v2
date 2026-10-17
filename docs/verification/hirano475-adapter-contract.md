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
  apiKey: approvedServerSecret,
  modelId: approvedImageModel,
  fetch: approvedTransport,
  timeoutMs: approvedDeadlineMs,
});
const result = await provider.execute(request, cancellationSignal);
```

必須設定はキー、modelId、通信、期限。環境変数やglobal fetchを自動取得しない。modelIdの許可集合は`gemini-3.1-flash-image`と`gemini-3-pro-image`であり、どちらも本番の既定には選択しない。期限は1〜300000ms。生成時の無効設定は値を含まない固定エラーで拒否する。

`ProviderRequest`と`ProviderResult`は変更しない。既存の`executeNurie`と`executeIllust`へProviderAdapterとして注入できる。直接呼出しでは第2引数にRun単位のAbortSignalを渡せる。既存の実行関数はまだ中断signalを渡さない。

`request.input`を改変せず単一text partへ送り、呼出元の`maxOutputTokens`をそのまま使う。runId、attemptNumberはProviderへ送信しない。安全設定の緩和、拒否後の言い換え、再試行、fallback、検索、参照画像、児童本人再現の経路は追加しない。

設計Aは専用factory、設計Bは既存factoryのdiscriminated config拡張だった。Aを採用し、既定factoryの非通信を既存テストのまま保つ。Bの内部応答decode分離は採用した。外部にtransport用の中間結果型を増やす必要はない。Model the Domain原則に沿い、最終状態は既存の判別unionに集約する。

## 結果と失敗の対応

| 観察結果 | ProviderResult |
| --- | --- |
| STOP、最終PNG1枚、既存parserに合格、1024×1024 | `succeeded`、生Base64、`delivery: complete` |
| STOPで最終画像なし、またはNO_IMAGE | `repairable_failure / empty_output` |
| 既知のprompt block・安全性・recitation・language等の拒否 | `refused / provider_refusal`。同居した画像は渡さない |
| HTTP 400 | `permanent_failure / invalid_request` |
| HTTP 401・403 | `permanent_failure / forbidden` |
| HTTP 404 | `permanent_failure / unsupported_model` |
| HTTP 429 | `repairable_failure / temporary_failure`。永久のquota枯渇と断定しない |
| HTTP 408・504、自前の期限切れ | `acceptance_unknown / provider_timeout` |
| 通信例外、本文接続断、外部中断、その他HTTP状態 | `acceptance_unknown / provider_execution_state_unknown` |
| 不正JSON・UTF-8・形状、未知finish reason、複数画像、非PNG、サイズ不一致、応答上限超過 | `acceptance_unknown / provider_result_invalid` |

形状不明をemptyや既知不受理にしない。MAX_TOKENSやCONTINUATIONは完了と見なさない。画像dataとtextを同一partに含む矛盾も拒否する。Providerの説明文、エラー本文、思考、キー、元入力、responseId等は結果へ複製しない。ログ出力はない。

送信先は固定originで、リダイレクトを拒否する。入力はUTF-8で64KiB、応答は本文読取中にも8MiBを上限とする。画像は既存parserの5MiB上限を使用する。期限はfetchだけでなく本文読取まで覆い、中断時には読取をキャンセルする。`performance.now()`で読取中と結果確定時にも期限を照合する。Nodeの検証では、タイマーが未実行でも時計が期限を超えた成功を返さない。遅れて届いた応答は破棄する。

[Cloudflareの時計仕様](https://developers.cloudflare.com/workers/runtime-apis/performance/)では、デプロイされたWorkersの時計はI/O後にしか進まない。このAdapterは同期CPU処理を強制停止する仕組みではなく、本番Workerでの厳密な実時間上限は未検証。本文と画像のサイズ上限を維持し、実接続PRでWorkerのCPU制限と中断経路を確認する。

## PNG検査とPR114の境界

Adapterは公開済みの`parseNurieOutput`を再利用してPNGを検査し、寸法を照合する。Illustの既存parserも同じ画像契約を持つ。CRCやPNG chunkの検査を再実装しない。合成FixtureのPNG生成は試験専用であり、入力検査コードではない。

PR114のhead `cab3d56e29569e0dc89fccadc75a7b9187ab7b9d`は取り込んでいない。基準mainのPNG parserにある圧縮データ等の厳密検査の不足は、このPRで解消したと扱わない。このAdapterの独立した受入条件はProvider応答変換と既存parserへの委譲であり、安全なArtifact保存・公開の完了条件にはPR114相当の共通検査取り込みが残る。

## 次のPRが満たす接続条件

1. Run受付・実行経路でnurie/illustを明示的に選び、承認済みのmodel・鍵・通信・期限を注入する。既定factoryは閉じたまま維持する。
2. 現行Nurie/Illustの1024トークン上限は、公式の1K画像1120トークンを下回る。modelの思考・text出力も含む上限と費用を見積もり、実行関数・予約予算・精算の同じ契約へ反映する。このAdapterは上限を黙って増やさない。モック互換性は現行上限で実API生成できる証拠ではない。
3. PR114相当の共通PNG検査を取り込み、検証済みPNGをR2へ保存する。`acceptance_unknown`は再送・解放せず照合対象に保つ。成功時だけ1画像クレジットを確定する。
4. 保存・表示・ダウンロード・再生成を別Runとして画面から通す。中断signalを既存実行関数から引き渡す接続も必要。
5. Manifestの`imageOutput`はPNG1枚、1:1、1K、1024×1024を記録した。本番model policyとrunnableの判断は未実施。費用承認後の実API評価、画質、保育用途の安全性、実モデル提供状況を確認してから公開判断する。
