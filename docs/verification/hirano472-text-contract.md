# HIRANO-472 テキスト共通契約

入力基準 `f1cd4a7e20744ae11987ff207c2eeee55da2e3b9`。branch `codex/HIRANO-472-text-persistence`。
専用worktree `~/.codex/worktrees/hirano-472-text-persistence/minori_v2`。
PR https://github.com/dooochi8/minori_v2/pull/120。最初の検証済みRun checkpointは `2b0387147c1f9a438e044662137e9f4877d71124`。以降の保存API統合は本PRの追加差分。未検証の契約を後続が完成扱いしない。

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
const target = useTextEditorTarget(generation.client, run.result.reference);
// hookは常に同じ順序で呼ぶ。targetがある時だけeditorを表示する。
<PersistentTextEditor target={target!} onUnauthorized={onUnauthorized} />
```

POST `/api/v1/organizations/:organizationId/ai-runs`。body `{feature_id,input,file_ids:[]}`、Idempotency-Key必須。
再生成POST `/api/v1/ai-runs/:runId/regenerations`、body `{input_override}`。parentの本人/園/featureはserverが検査。
GET `/api/v1/ai-runs/:runId`は既存契約。succeededは精算settled/reconciliation_pendingでも本文を返し、empty/refused/failedはoutcomeで区別。acceptance_unknownはoutcomeなし/reconciliation_pendingで再送・再生成しない。
text result.contentは固有出力のロスレスJSON文字列。mail2欄、seisaku9欄、youroku3欄を `decodeTextDraft`/`encodeTextDraft`で扱う。plain textへ潰さない。AI原文はai_run_results、編集とは別。
clientは401/403/404/410/409を区別し、5xx/送信不明はunknownにする。unknownで自動再実行しない。受付中のキーだけをsessionStorageへ保存し、reload後も未確定をロックする。本文は保存しない。

## feature関数契約

`TEXT_FEATURES[featureId].execute({runId,body,provider})`（HIRANO-847 までは機能ごとの `executeMailReply` など）の署名をそのまま利用できる。共有 `executeTextFeature` がproviderを一度だけ包み、実attemptNumberとAbortSignalを注入し、ProviderResultの原output/requestIDを捕捉する。各ownerに署名変更は要求しない。
各ownerがoptional `attemptNumber?:1|2,signal?:AbortSignal` やresultのrequestIDを追加しても、このwrapperを二重呼出に変えない。
原AI出力を各固有関数のPrompt/Schemaで検査してから不変保存する。Schema上限4096 codepoints/fieldを守り、全9欄・JSON escaping込み256KiB、HTTP512KiB以内に統一する。

## Draft/Version/ShareSnapshot

text artifactIdは `ai_run_results.result_reference`。画像Artifactへ本文を偽装しない。
POST `/artifacts/:artifactId/drafts`（bodyなし、または任意の`{initial_text}`） → `{id,artifact_id,organization_id,user_id,feature_id,revision,text}`。
GET/PUT `/drafts/:id`。PUT `{expected_revision,text,create_version:false}`。trueだけ明示版を作る。409では上書きしない。
GET `/drafts/:id/versions` → `{items:[{version,text,saved_at}]}`、直近20件。
POST `/drafts/:id/versions/:version/restore` は追加のbody `{expected_revision}`を必須として競合を拒否する。復元は版消費なし。
POST `/artifacts/:artifactId/shares` `{draft_id?,draft_revision,visibility}`。visibilityはorganization/administrators。既存合成UIのmanagersをHTTPへ送らない。
GET/DELETE `/shared-artifacts/:shareId`。DELETE body `{reason?}`。全mutationにIdempotency-Key必須。
snapshotは現在の自動保存済み下書きのコピー。共有前の未明示保存編集を含むようUIがflushし、revision一致を要求する。元会話へ権限を与えない。
画像共有は今回未対応として拒否。退会削除Q67/REL-BLOCK-01は未解決で完成扱いしない。

## ローカル検証

```sh
export PATH=$HOME/.nvm/versions/node/v24.11.0/bin:$PATH
pnpm install --frozen-lockfile
pnpm typecheck
node apps/api/tests/helpers/hirano472-text-preview.mjs --check
pnpm --filter @minori/client exec vite build --config fixtures/hirano472-text/vite.config.ts
node apps/api/tests/helpers/hirano472-text-preview.mjs --common-ui --port=5472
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


## 保存APIの統合と限界

`PersistentTextEditor`は `apps/client/app/shared-form/persistent-editor.tsx`。既存のデモ用shared-formと固有composeを上書きせず、HTTP/D1につながる共通部品として提供する。client/部品の公開署名は本書の例を使う。利用者・園・成果物が変わると即時に古い本文を隠し、遅延応答を捨てる。seedなしの初回Draft取得POSTはbodyなし。明示引継ぎは後述のinitial_textを使う。個別機能は型付きinputをwireへ変換して渡す。

- mailはsubject/body、seisakuは9欄、yourokuはdraft/cautions/revision_candidatesの3欄。空欄、前後空白、改行をJSON内で保持する。
- 自動保存500msは明示版を消費せず、版を保存した時だけ最大20版。版一覧は最大20件の本文を返すため、単体512KiBの20倍を限定上限として読む。
- 明示保存・復元・共有はrevision CAS。共有前に変更を自動保存し、現在revisionから独立snapshotを作る。copyは直前に本人と所属・Draftを再確認する。
- 同じキー別payloadは409。receiptは本文を含まず保持期限を持つ。整理済み保存版のrestore再送、後でrevisionが変わった既存Draftのcreate再送は、当時本文を再構成できなければ409で閉じる。保存操作を再実行しない。
- snapshotの作成者権はmember.idへ固定。退園・再入園で旧共有の作成者権は戻らない。管理者解除は理由を要求し、auditへ同batchで保存する。
- 共有保持は仕様既定の共有日から365日。園別30/90/180/730日の設定連携は未実装。期限/解除時の閲覧拒否は実装し、解除時に30日後のdelete_afterを記録するが、期限後の物理purge jobは未接続。Q67/REL-BLOCK-01の解決を意味しない。

ローカル画面は http://127.0.0.1:5472/ 。owner@example.test、member@example.testはfixture専用合成アカウント。入力→個人情報確認→Mock生成→編集→明示保存→reload→版復元→コピー/共有を操作する。通常製品routeの固有接続は473/474/478が担当する。

## 検証の途中経過

既存dispatch/image境界49/49成功（`/tmp/hirano472-dispatch-tests.log`）。新content routerの分離コピーD1試験2/2成功は子の証拠であり、統合後の全体検査の代わりにしない。統合後typecheck/lint・実HTTP・ブラウザ・独立2レビュー・全体verify・最終head CIは結果を追記する。

最初のCIで8KiB前提の既存試験が失敗した。原本 `/tmp/hirano472-ci-checkpoint1-failed.log` を保持し、仕様上限256KiBへ揃えた。IndexedDB pending-open試験は別担当の基準版全体検査で失敗/単独成功の報告があり、未確定の既存失敗として最終版でも確認する。


## 独立レビュー1回目と修正

同一入力721fa811、同一受入条件で別コンテキストのSol 6.1/xhigh 2名が読取レビュー。2名とも選択園の束縛不足と、受付後認可失敗時のキー削除を指摘。1名がコピーのJSONキー順依存を追加指摘。3点とも採用した。モデル/要求effortは各rolloutのturn_context line 8で確認（review_a 01a14967-6c74-7e21-9549-cdb3e5eae9e6、review_b 01a14967-99b2-7822-adee-d378c9f6ada0）。内部推論深度やOS強制は観測していない。

新text document endpointは全て必須header `X-Minori-Organization-Id` を受け、対象の園との一致を認可前に検査する。利用者指定の選択園であり、actorの認可根拠にしない。Draft応答にも園/本人/機能を返してclientで再照合する。保存・共有・版一覧・復元・解除も同じ選択園へ束縛する。通常Runの園は既存path/Run検査を継続する。

受付済みmutationの後段認可確認が失敗した場合は、本文を返さず `mutationMayHaveCommitted` を返し、hookは受付キーを保持する。コピーは原JSONプロパティ順によらずTEXT_FIELDSの画面順を使う。fixtureは原出力のキー順を反転し、原文不変と画面順コピーを実動作で確認する。

修正前の回帰原本は `/tmp/hirano472-review-regression-red-client.log`（503後unauthorizedで未確定情報なし）、`/tmp/hirano472-review-regression-red-http.log`（選択別園なのに201、期待404）。721fa81全体verifyは修正前版として途中停止、結果を全体成功にしない。721fa81実HTTPは全照合通過後にcleanupの初期化順でexit 1、0e912bcで修正した。最終版で再実行する。


## PR自動レビューの追加指摘

成功mutationの不正/途中切断JSONはunknown、Providerのrepairable理由は元コード保持として修正済み。別のP2でSessionの通信障害/5xx/壊れた応答を未認証へ潰す点を確認した。TDDでSessionと所属園取得の一時障害をunavailableへ区別し、後段確認ならmutationMayHaveCommittedとpendingキーを維持する。401/本人不一致/実際の所属拒否では引き続き本文を返さない。修正前のログは `/tmp/hirano472-session-transient-red.log` と `/tmp/hirano472-garden-transient-red.log`。2ee全体verifyは追加修正前版として途中停止し、成功と報告しない。


## 編集引継ぎ・現在値・項目別コピーの確定契約

`useTextEditorTarget(client, artifactId: string | null)`はclientとartifactの組に専用activationを発行する。A→B→Aでも別targetとなる。`PersistentTextEditor`の新しいpropsは`target`、任意の`initialDraft:{target,value}`、`onChange(state)`、`copyFields`、`fieldLabels`、`onUnauthorized`。旧client/artifactId propsは使わない。TextScope/TextClient/useTextGenerationはfeature型を保持するgenericになった。

```tsx
const generation = useTextGeneration({featureId: "mail", organizationId, userId, onUnauthorized});
const target = useTextEditorTarget(generation.client, artifactId);
const initialDraft = useMemo(() => target && explicitInheritedValue
  ? {target, value: explicitInheritedValue} : undefined, [target, explicitInheritedValue]);
// 初回手動編集または生成開始時に保持を選んだ値だけを、成功した次artifactへ明示する。
// 園/本人/機能の切替時は呼出元の引継ぎ判断も破棄する。
return target ? <PersistentTextEditor target={target} initialDraft={initialDraft}
  onChange={state => { current.current = state; }}
  fieldLabels={{subject: "件名", body: "本文"}} copyFields={["subject", "body"]} /> : null;
```

`TextEditorState<F>`は`{kind:"loading"|"unavailable",target}`または`{kind:"ready",target,draftId,revision,value:Readonly<TextDraftByFeature[F]>}`。未保存の印はどのkindにもあり、`textEditorUnsaved(state,target)`か、再読込の前の編集を除いて見る`textEditorUnsavedExceptEditBeforeReload(state,target)`で求める。kindで絞った後の状態を渡すと型検査で失敗する（HIRANO-728。以前のreadyの`dirty`は廃止）。保存・版の復元・共有などの操作中かは`textEditorOperating(state,target)`で、次の生成で置き換えてよい下書きは`replaceableTextEditor(state,target)`で求める。後者は、対象が同じで操作中でなく、再読込の前の編集も残っていないreadyだけを返す（保存前の本文があるだけなら返す）。操作の印を直接読む書き方は型検査で失敗する（HIRANO-903）。通知値はeditorが所有する単一のtextから導く読取snapshotで、textareaのcontrolled値として戻さない。入力イベントと同じ更新で通知し、直前入力を次のクリックが取得できる。未保存は、直近の保存確認値との各欄比較（JSONキー順に依存しない）で差があるか、再読込の前の編集が残っていること（HIRANO-820）を指す。autosave後にfalseでも編集本文は保持対象になり得るので、保持を未保存の印だけで推測しない。

seedは同一targetオブジェクトだけを受理する。別園/本人/機能/artifact/activationのseedと遅延結果/通知は破棄する。seedありPOSTだけ`{initial_text:string}`を送り、sourceのfeatureで全2/9/3欄を検査して、新規INSERTの時だけ採用する。既存Draftはseedを無視して現在値を返す。取得後PUTを追加しない。create receiptは現在Draftの同revisionを再確認して再構成し、後で改訂済みなら409で閉じる。本文をreceiptへ複製しない。

`copyFields={["subject","body"]}`で件名/本文の個別コピーを追加する。コピーは同じ正本から指定欄だけを加工せず選び、全体コピーはTEXT_FIELDS順。認可待ち中の入力を許可し、認可完了後かつclipboard呼出直前の同target現在値をコピーする。対象切替/abort/401では書き込まない。clipboard呼出を既に発行した後のOS操作取消までは保証しない。

設計は独立2案を比較し、API一回seed＋editor内部正本を採用。controlled headless案は保存/復元/共有を呼出元へ移す差分が広く、bodyless APIだけでは新規/既存判定も不足するため不採用。候補Aの生成hook全体拡張は、固有ownerが持つ明示的な保持判断/成功Run対応へ責務を維持し、editor対象helperとseedへ縮小した。APIの原子的初期化、単一正本、即時通知、activationで同じ品質境界を保つ。

両設計agentのturn_context L8はSol6.1/xhigh（editor_design_a 01a14978-66b2-7261-b763-1679b93dfbbc、editor_design_b 01a14978-897d-7102-aba0-7b1a0a857465）。同じモデルの独立案であり、多モデル比較ではない。2/9/3欄のseed/既存Draft保護は実D1でred→green、client/model関連16件成功。新しいUI契約のブラウザ・独立レビュー・最終head verify/CIは次checkpointで結果を固定する。生成受付からDraft初期保存完了までにreloadした場合の未保存引継ぎ本文はメモリだけであり、耐久化完了と表示しない。

独立レビュー2本が一致した整形差による自動保存の再予約は、dirty・起動条件・保存状態表示を同じ項目比較に揃えて修正した。修正前d183c34の実ブラウザでは、整形付きDraftを開いて追加文字を500ms以内に戻すとdirty:falseでも「保存します」が残ることを再現した。修正版での再確認結果は後続証拠に記録する。


## 通常routeでの同一DB証拠と正常終了

機能固有routeを含むclient buildの後、`node apps/api/tests/helpers/hirano472-text-preview.mjs --port=5473 --dump-evidence --control-stdin > /private/tmp/hirano472-normal-browser.log 2>&1`をstdinが接続した専用端末で起動する。Codexでは`exec_command`の`tty:true`を付け、返ったsessionに`write_stdin`で`stop\n`を送る。共通画面なら同じコマンドに`--common-ui`を追加する。

ブラウザ操作後、同じ端末へ`stop`+Enterを送る。serverは接続を閉じ、実行中dispatchを待ち、同じ使い捨てD1の`ai_runs / ai_run_results / drafts / artifact_versions / shared_artifacts / quota_reservations`と`providerCalls / sourceVersion`を`browserD1Evidence`のJSON行としてstdoutへflushする。Miniflare dispose完了後に`fixtureStopped:true,disposed:true`をflushし、exit 0にする。通常routeでも`--dump-evidence`で同じ採取が可能。ログのJSON行から動画のRun/Draft/Version/ShareSnapshot/本文と精算を突合する。

SIGTERMのexit 143はこの正常終了と同じ証拠にしない。`browserD1Evidence`行・`fixtureStopped`行・exit 0の全てを確認する。ローカルstdinだけの制御であり、HTTP endpoint/本番bypassは追加しない。


## 共通CI回帰2件の修正根拠

a52a2b3で後続CI失敗をローカルにも再現した（`/tmp/hirano472-shared-ci-red.log`、2件とも失敗）。完了後purge試験だけはfeature_id=mailなのに旧汎用input `{subject,body}` とplain text出力を使っており、今回の固有Prompt/Schema検査に拒否されていた。正規のmail fixture/wire入力とsubject/body JSON出力に直し、completed・原文一致・同じProvider1回・purge前後の全正本同一・再送503を引き続き検証する。製品側の出力検査や成功条件は緩めない。

wave8 schema試験の旧65,537文字拒否は、移行0019の256KiB byte上限と不一致だった。共通定数TEXT_CONTENT_MAX_BYTESのちょうど上限を受理し、+1 byteをCHECK拒否する試験へ合わせた。ASCIIに加え日本語でもBLOB byte長を検証し、文字数へ緩めない。共有ownerでこの2試験だけを修正し、各consumerは独自に変更しない。


## Clipboard失敗と保存の独立

Clipboardの非対応・書込拒否は、対象付きのコピー通知として表示する。編集中の値・dirty・保存済みdocumentは変えず、処理の終了後に自動保存と明示保存を継続できる。認可GETと本文検査はこの通知へ潰さない。Session・本人・園・対象の変更、abort、401/403/404では引き続きコピーを拒否し、古い対象の遅延結果も捨てる。公開propsとHTTP契約は変更しない。

固定94f5製品の実ブラウザで、認可GET成功後のwriteTextへNotAllowedErrorを注入し、編集・保存disabled/dirty:trueを再現した。reloadすると未保存値が失われることも確認した（`/private/tmp/hirano472-recording/clipboard-browser-red-settled.log`）。OSの権限UIを実際に拒否した試験ではない。修正版の実動作・独立レビュー・最終検査は別の固定版証拠へ記録する。

IndexedDB pending-open試験は50msの独自raceを除き、5秒の試験全体期限内で元Promiseの専用error/codeを直接待つ。setImmediateのみ100ms遅延した制御実験で、旧raceの型失敗後も元Promiseがstorage_unavailableへ正しく拒否され、新しい待機が成功することを確認した。製品のclose契約や拒否条件は変更しない。元の断続失敗時のError本文は未取得のため、その実行原因を確定したとは扱わない。

## 操作状態と受付済みRunの回復

ready通知に操作の印を追加する。consumerは通知を同期refに保持し、`replaceableTextEditor(state,target)`がnullでない場合だけ再生成を、`textEditorOperating(state,target)`がfalseの場合だけ履歴切替を確定する。未保存の印は安定性の代用にしない。

`submit/regenerate(input, {onAccepted})`は認可確認済み受付の`TextRunReceipt`をURL更新前に同期通知し、明示的な`TextSubmissionResult`も返す。ready/observation_failedの`target === receipt.target`だけを、その受付への引継ぎ条件にする。`retryObservation()`は現在のobservation_failedだけをGET再観察し、新POSTやProvider/消費を増やさない。

通知順序、選択activation、失敗/取消/古い応答、端末掃除とunknownの区別、利用例と設計判断は[共通回復契約](hirano472-contract-recovery.md)を参照する。固有画面の接続は各ownerが担当する。
