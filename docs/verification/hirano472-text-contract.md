# HIRANO-472 テキスト共通契約

入力基準 `f1cd4a7e20744ae11987ff207c2eeee55da2e3b9`。branch `codex/HIRANO-472-text-persistence`。
専用worktree `/Users/norihitohirano/.codex/worktrees/hirano-472-text-persistence/minori_v2`。
PR/headは検証checkpoint時に追記する。未検証の契約を後続が完成扱いしない。

## 工程と判断

- how。受付→認可snapshot→予約→D1 outbox→ローカルdispatch→機能executor→原文保存→精算→認可GETを確認。
- architect/plan-eng-review。既存feature関数を直接拡張する案と、単一ProviderAdapterで包む案を比較。後者を採用し、固有ownerの変更と独立にattempt番号・signal・request IDを保証する。新Run storeや二重Provider呼出は作らない。
- blocking first steps。Issue再取得・In Progress、managed worktree、base SHA、原API不存在と仕様の確認。
- independent workstreams。共有Run/clientは主担当、content永続化は独立出力先のworker、認可仕様は読取explorer。
- shared mutable state。root依存・schema・indexの統合は主担当だけが行う。
- smallest safe decomposition。結合したRun経路は主担当が保持し、保存domain/routerのみ独立成果として統合する。
- 原文playbookの再baseは人の禁止により実施しない。独立2レビューと最終head検査を行う。
- search-first。既存Hono/D1/認可/Usageを再利用、新依存なし。security-reviewは本人・園・role・Session・revision・idempotency・退園epochを対象とする。

## 共通生成HTTP/client

`createTextClient({featureId,organizationId,userId})`は `apps/client/app/text-generation/client.ts`。
`useTextGeneration`は同ディレクトリhooks.ts。公開状態を確認してsubmit、URLのorganizationId/runIdを復元し、既存Run GETを観察する。
全本文操作の前後にSession本人と所属園を再確認し、hookはscope変更/abort/旧遅延応答を破棄する。

```tsx
const generation = useTextGeneration({ featureId: "mail", organizationId, userId, onUnauthorized });
await generation.submit(mailInputToWire(input));
await generation.regenerate(mailInputToWire(input));
// completed/succeededのresult.referenceを渡す。現在の編集を保持する判断は呼出元で行う。
<PersistentTextEditor client={generation.client} artifactId={run.result.reference} onUnauthorized={onUnauthorized} />
```

POST `/api/v1/organizations/:organizationId/ai-runs`。body `{feature_id,input,file_ids:[]}`、Idempotency-Key必須。
再生成POST `/api/v1/ai-runs/:runId/regenerations`、body `{input_override}`。parentの本人/園/featureはserverが検査。
GET `/api/v1/ai-runs/:runId`は既存契約。succeededは精算settled/reconciliation_pendingでも本文を返し、empty/refused/failedはoutcomeで区別。acceptance_unknownはoutcomeなし/reconciliation_pendingで再送・再生成しない。
text result.contentは固有出力のロスレスJSON文字列。mail2欄、seisaku9欄、youroku3欄を `decodeTextDraft`/`encodeTextDraft`で扱う。plain textへ潰さない。AI原文はai_run_results、編集とは別。
clientは401/403/404/410/409を区別し、5xx/送信不明はunknownにする。unknownで自動再実行しない。

## feature関数契約

`executeMailReply/executeSeisaku/executeYouroku({runId,body,provider})`の既存署名をそのまま利用できる。共有 `executeTextFeature` がproviderを一度だけ包み、実attemptNumberとAbortSignalを注入し、ProviderResultの原output/requestIDを捕捉する。各ownerに署名変更は要求しない。
各ownerがoptional `attemptNumber?:1|2,signal?:AbortSignal` やresultのrequestIDを追加しても、このwrapperを二重呼出に変えない。
原AI出力を各固有関数のPrompt/Schemaで検査してから不変保存する。Schema上限4096 codepoints/fieldを守り、全9欄・JSON escaping込み256KiB、HTTP512KiB以内に統一する。

## Draft/Version/ShareSnapshot

text artifactIdは `ai_run_results.result_reference`。画像Artifactへ本文を偽装しない。
POST `/artifacts/:artifactId/drafts` → `{id,artifact_id,revision,text}`。
GET/PUT `/drafts/:id`。PUT `{expected_revision,text,create_version:false}`。trueだけ明示版を作る。409では上書きしない。
GET `/drafts/:id/versions` → `{items:[{version,text,saved_at}]}`、直近20件。
POST `/drafts/:id/versions/:version/restore` は追加のbody `{expected_revision}`を必須として競合を拒否する。復元は版消費なし。
POST `/artifacts/:artifactId/shares` `{draft_id?,draft_revision,visibility}`。visibilityはorganization/administrators。既存合成UIのmanagersをHTTPへ送らない。
GET/DELETE `/shared-artifacts/:shareId`。DELETE body `{reason?}`。全mutationにIdempotency-Key必須。
snapshotは現在の自動保存済み下書きのコピー。共有前の未明示保存編集を含むようUIがflushし、revision一致を要求する。元会話へ権限を与えない。
画像共有は今回未対応として拒否。退会削除Q67/REL-BLOCK-01は未解決で完成扱いしない。

## ローカル検証

```sh
export PATH=/Users/norihitohirano/.nvm/versions/node/v24.11.0/bin:$PATH
pnpm install --frozen-lockfile
pnpm typecheck
node apps/api/tests/helpers/hirano472-text-preview.mjs --check
node apps/api/tests/helpers/hirano472-text-preview.mjs --port=5472
```

loopbackのみ、使い捨てMiniflare D1、server-owned synthetic Provider。終了時破棄。通常manifestはrunnable:falseを維持し、本番入口や公開テストAPIを増やさない。
fixtureはworkerを明示的に駆動する。HTTP受付自体は実Providerを呼ばない。

## 関連要件

REQ-APP-01/T-APP-01、REQ-APP-02/T-APP-02、REQ-APP-03/T-UI-01、REQ-APP-04/T-SAFE-01、REQ-CONTENT-02/T-DRAFT-01、REQ-CONTENT-03/T-SHARE-01、REQ-CONTENT-04/T-SHARE-02。
実Provider品質・本番・iOS実機は今回未検証。GUI、永続化統合、独立レビュー、verify/CIは進行中。

## 共通Run checkpoint 1

2026-10-17 JST。Node24、型検査成功。`--check`の実HTTP/ローカルD1でmail/seisaku/yourokuの3件がsucceeded/settled、各1credit。Provider呼出3回、同受付キー再送で追加呼出なし、別本人GETは403。本文とai_run_resultsを照合。証拠原本 `/tmp/hirano472-run-http.log`。
Run IDは順に `45b2f8a3-a11f-4094-9a01-14e44fa8eefa`、`4be2c188-1e3b-4460-81e4-dcf04b508af8`、`d1eb0f03-d483-4bc9-9fd3-942999cb4bbe`。
親セッションのrollout turn_contextでモデルgpt-6.1-sol、要求effort xhighを確認。内部推論深度の観測ではない。
保存UI/persistence HTTPはこのcheckpointでは未完了。
