# HIRANO-474 製作レシピ接続・検証計画

更新: 2026-10-18 JST。最新結果は末尾のStage I。共有固定5b7dd69の受領・固有接続・通常画面と同D1の実証を完了した。実Provider・本番公開・runnable化は残る。Stage Aの計画とStage Hまでの結果は当時の履歴として保持する。

## 担当と固定入力（Stage A当初）

- Issue: HIRANO-474（Team hirano / Project minori_v2）。2026-10-17に `./scripts/linear get --id HIRANO-474` で再取得し、In Progressへ更新・読戻し済み。
- base: `f1cd4a7e20744ae11987ff207c2eeee55da2e3b9`。リモートmainも同じSHA。
- branch: `codex/HIRANO-474-seisaku-flow`。
- worktree: `/Users/norihitohirano/.codex/worktrees/hirano-474-seisaku-flow/minori_v2`。
- 共有checkoutはHEAD `30e886e719f2253e6b7b55176031fda7f1c91fac` のまま読取専用。調整ストアには書かない。
- 上流依存: HIRANO-472の固定API/client checkpointを未受領。架空API、自前永続store、未承認の共通exportは作らない。
- 実行記録の `turn_context` は model=`gpt-6.1-sol`、effort=`xhigh`。要求と一致。これはランタイム記録の値であり、内部推論深度の観測ではない。

## 使用手順と分担

日本語poteto-mode入口、実行対応、feature playbook、how、architect、plan-eng-review、plan-design-review、verify、security-review、search-firstを確認。installed pstackのprovider-dispatchも確認。

- [x] Blocking first steps: Issue、main、所有境界、専用worktree、既存経路の確認。
- [x] Independent workstreams: 472が共通基盤、474は製作固有の画面・契約・Fixture・試験・証拠。共有ファイルへ書き込まない。
- [x] Shared mutable state: Git作業先、依存install、実行出力を専用worktreeへ隔離。GUIは使用前に自チャットで申告し、親が調整する。
- [x] Smallest safe decomposition: 製作固有の実装は本担当が一貫して所有。共通基盤の設計を再探索するarchitect panelは対象外。472が決めた契約受領後にconsumer設計を照合し、最終の独立2レビューを別contextで実施する。
- [ ] 既存contractに対するFixture修正と関連検査。
- [ ] 472契約/固定SHA/fixture起動方法を親経由で受領し、許可された通常mergeで統合。
- [ ] 製作固有consumer、画面接続、例外/競合/権限切替の実装。
- [ ] 実HTTP・local D1・実ブラウザ連続録画・保存値照合。
- [ ] pnpm verify、同入力の独立2レビュー、通常push/PR/最終head CI、Linear記録と読戻し。

原文のrebase/force/自動mergeは担当契約により適用しない。新しい依存や外部連携の追加予定はなく、search-firstは既存実装の再利用調査まで。親が設計した共有責務は本担当で置換しない。副作用・認可・失効・古い応答はsecurity-reviewの境界として検証する。

## 正本と関連Test ID

| 要件 | Test ID | 本担当で確認する振る舞い |
|---|---|---|
| REQ-APP-01 | T-APP-01 | /ai/seisaku独立画面。兄弟Appの入力・履歴と混在しない |
| REQ-APP-02 | T-APP-02 | production runnable:false。通常受付は拒否。server-ownedローカルMockのみ |
| REQ-APP-03 | T-UI-01 | 9項目の可読性、入力/結果/コピー、エラー、キーボード、狭い画面 |
| REQ-APP-04 | T-SAFE-01 | AI出力は下書き。送信/提出/公開済みと表示しない |
| REQ-CONTENT-02 | T-DRAFT-01 | 原文不変、編集を別管理、明示保存だけ20版、409を隠さない |
| REQ-CONTENT-03 | T-SHARE-01 | 現Draftのsnapshot、園/本人の認可、共有後の変更と分離 |
| seisaku固有 | T-FEAT-02 | 素材/年齢/季節、9項目、安全注意の分離 |

出典は `docs/requirements/v0.7/01-product-requirements.md`、`03-data-architecture.md`、`04-api-contract.yaml`、`05-ai-feature-specs/core6.md`、`09-change-log.md`、`11-requirements-traceability.md`。API文書にある経路は実装済みの証拠にしない。

## 現行経路の追跡

1. `routes/seisaku.tsx` がSessionと所属園を取得。本人/園scopeのkeyでフォームを再マウントする。
2. `seisaku-compose/components.tsx` が素材・年齢・季節、9項目の編集、コピーをメモリ内で保持。確認後は未公開表示で止まり、生成ボタンは無効。
3. `phases.ts` が入力→個人情報確認→未公開を管理。入力を戻しても別stateの手動編集は消えない。コピーはattemptを無効化して古い成功表示を捨てる。
4. `navigation-guard.tsx` が移動/園切替時の破棄確認とbeforeunloadを持つ。Session失効時のunmountは確認しない。
5. `executeSeisaku` は既存入力parse→データブロック付きPrompt→ProviderAdapter1回→normalize→既存9項目parseを通す単体関数。completed/empty/refused/failed/acceptance_unknownを区別する。
6. `shared-form` の現行保存/共有は合成画面のメモリ内モデル。製作画面の永続経路として扱えない。`apps/api/src/transport` とAPI入口にDraft/Version/ShareSnapshotのHTTP実装は見つからない。

既存の元出力の恣意的な9項目分割・取り込みUIはない。今後は認可済みRunのtyped JSONだけを9項目へ写し、自由文を推測分割しない。原AI出力と手動編集は別で持ち、再生成・入力へ戻る操作で編集値を上書きしない。

## 472から必要な確定契約

- 上流PR、branch、base/head SHA、通常mergeの指示、契約文書、fixture起動コマンド。
- Run受付/認可済みGETの関数名、export元、request/response型。seisakuのwire入力は `source_materials/target_age/season`、結果は既存 `SeisakuDraft`。
- draftの原Run/本人/園への関連、復元locator、非先頭園でのreload復元と園選択の解決順。
- 9項目JSONの表現。既存API文書はDraft.text文字列だが、共有基盤の実装表現を未受領のため推測しない。構造とUnicode/改行/手動空欄を往復できることが必要。
- 作成/保存/GET/版一覧/復元/共有snapshotの既存clientと実HTTPの対応。revision/expected_revision/create_version/draft_revisionの確定名称と409の型。
- empty/refused/failed/受付不明/精算待ちの型と表示。受付不明を自動再POSTしない。succeededかつreconciliation_pendingでも仕様どおり認可済み本文を扱う。
- Session401/403/404・園/本人切替で旧本文と操作を同期的に無効化し、遅い旧200で復活させない責任の所在。
- server-owned Mock注入。production manifest/通常経路を開けず、provider呼出/クレジット/余分なPOSTを観測できるfixture。

## 固有実装の設計判断

候補A: 共通text consumerへ製作固有の入力/9項目editorだけを差し込む。候補B: 製作独自にHTTPと保存状態を持つ。

採用予定はA。HTTP/認可/競合/永続化の所有者を472へ保ち、BによるMock永続storeや共有処理の重複を避ける。consumerの具体的な型・関数は472の契約受領後に確定する。

UX判定はMissing states（生成・永続保存・共有が未接続）。技術判定はUnder-specified（472契約受領前のconsumer接続）。製作固有Fixtureと境界試験は独立して進められる。

## 検証マトリクス

| 条件 | 観測する証拠 |
|---|---|
| 入力→確認→Run受付→GET→9項目 | HTTP status、Run ID、各項目、typed parse、provider呼出1回 |
| 手動編集→入力へ戻る/再生成 | 元AI値と編集値の双方。編集を黙って置換しない |
| 明示保存→reload | Draft ID、revision、Version ID、9項目の完全一致 |
| 20版、復元、自動保存、共有 | 明示保存だけ版数増。21回で直近20、復元/共有/自動保存は増えない |
| 409 | 最新データを黙って上書きせず競合表示。共有snapshotを作らない |
| 非先頭園 | 同一本人が複数園所属、2番目園で生成/編集/保存/reload後に同園/Run/本文 |
| 別園/別本人/非所属/401/遅い旧200 | 旧本文とcopy/save/share操作が残らない。権限外HTTP拒否 |
| empty/refused/failed/受付不明 | 下書き成功と区別。受付不明は二重POSTしない |
| 通常受付 | production runnable:falseで拒否、Provider呼出0回 |
| コピー/共有後の編集 | 9項目のコピー内容、snapshot固定値、共有で版数が増えない |

ブラウザ録画は入力→確認→ローカルMock生成→編集→明示保存→reload→復元→コピー→共有を1本の連続動画とする。静止画連結にしない。動画はGitに追加せず、対象SHAとRun/Draft/revision/Version/Snapshot/保存値、絶対pathを証拠へ記録する。GUI利用前に親が読める自チャットへ申告する。pnpm verify、独立2レビュー、最終head CIも別途必要。

## 現在の未達と次の一手

Stage Bは親から472の検証済みcheckpointを受領後に進む。現時点では実HTTP/local D1/画面接続/録画/独立レビュー/CI/PRは未実施。実Provider・実AI品質・費用・公開・本番・iOS実機は今回の許可外または元Issueの残条件であり、ローカルMockの成功で置換しない。

## Stage Aで確認した差分

- 既存Fixtureの `haru-paper.how_to_play` が入力外のかごを要求し、`aki-beads.preparation` が入力外の盆を要求していた。どちらも追加道具を使わない内容へ修正する。
- 固有contract試験に既知の付帯道具の検査を追加。修正前は7件中6件成功、1件が `haru-paper adds tool かご` で失敗した。これはFixture内の限られた語彙の検査であり、実AIの材料準拠を保証しない。
- 現行Run GETには `MAX_RESULT_CONTENT_CODE_UNITS = 8 * 1024` があり、各項目4096 code pointの製作9項目の上限とは異なる。472の確定契約で9項目を切捨てず扱える結果/Draftサイズ境界と超過時エラーを確認する。共有ファイルは改修しない。

## Stage B前半の固定入力とconsumer設計

2026-10-17 JST。上流PR #120（`codex/HIRANO-472-text-persistence`）の固定head `2b0387147c1f9a438e044662137e9f4877d71124`を通常mergeした。merge commitは`65088ed7addcca34489acfda40e2d224e9dd0687`、両親は本担当`dd80568c8ab1965a07e63158b0176bd6b9f0ad80`と固定2b。conflictなし。取り込み差分は共通Run/client/contract/DB等19ファイルであり、本担当は共有ファイルを編集しない。

今回は入力→個人情報確認→Run受付/観察→構造化結果表示だけを接続する。Draft/Version/ShareSnapshotのserverおよびPersistentTextEditorは2b未実装なので、clientの将来メソッドや文書の例は呼び出さない。保存・共有は次の固定checkpoint受領後に統合する。上流CI 39024241897には旧8193文字上限期待の既知失敗があり、共通ownerが修正中。本担当が共通試験を変更して隠さない。

- 入力は既存parseSeisakuInput/seisakuInputToWire、受付・認可・観察はuseTextGenerationを利用する。
- URLのorganizationId/runIdはselectTextRunGardenで所属園に解決する。本人/園keyでフォームを破棄する。園の明示変更時は両URLパラメータを除去する。
- 9項目はdecodeTextDraftでロスレス復号する。原文と編集本文を別管理し、手動編集が一度でもあれば受信した再生成結果で上書きしない。入力に戻っても編集を保持する。
- 成功、空、拒否、失敗、受付不明、精算待ちを表示で区別する。受付不明は追加POST・再生成を無効化する。401/403/404等の取得拒否では旧本文とコピー操作を即時隠し、保持stateも破棄する。
- 通常manifestのrunnable:falseは維持する。ローカルのserver-owned synthetic Providerだけで実HTTP/使い捨てD1を検証する。
- UIの既存focus/押下/reduced-motionを維持し、不要なアニメーションは追加しない（emil-design-eng）。

Stage A固定版の検査: lint/boundaries/typecheck、root496件、API360件は通過。DB検査中に旧版の全検査を停止（exit143）したため、DB/buildを成功扱いしない。最終統合headでpnpm verifyが必要。Stage A独立2レビューはdd80568の3ファイルのみ、指摘なし。Stage B最終差分のレビューとは別。

## Stage B前半の実測結果

製品ソース固定head `a50a4d4df69475135c39dac4a2563727b721533e`。生成接続後の型検査、製作専用22件、lint、workspace境界、web buildは成功。HTTP検査時のソースとこのcommitの9ファイルをbyte比較し、同一であることを`tmp/hirano474-evidence/stage-b-run-metadata.json`へ記録した。

実HTTP/使い捨てD1は`stage-b-run-http.log`。製作Run `86d78467-0663-456d-8bd3-41167dc6721d`がsucceeded/settled/1credit、9項目とai_run_resultsが一致。同受付キーで追加Provider呼出なし、別本人403。3機能の成功に加え、mail入力のrefused/empty/failed/unknown/maxの5probeも実行した。前3件0credit、unknownはoutcomeなし/reconciliation_pending/0credit、max1credit。5probeのHTTP値を製作固有の実測へ読み替えない。

専用headless Chromium（新規起動・専用context、151.0.7922.34、他タブへ接続せず）の実画面では、2番目園empty-gardenで生成→9項目→編集（改行/前後空白/空欄）→入力へ戻る→再確認→再生成→編集保持→タイトルコピー→reload→同園Run復元→園切替破棄を確認。未保存の編集はreload後に原AI値へ戻ることも確認した。初回Run `84f89554-ec14-4cbb-bfc2-bf6b02dbceaa`、再生成Run `61fbd507-3957-46ec-9689-b0f8cf37ce1d`。製作入力によるrefused/empty/failed/unknown/maxの5件も実操作し、unknownはボタン無効・追加POSTなし、maxは全9項目4096文字。狭幅390pxで横あふれなし。ブラウザ全体のRun関連POSTは初回/再生成/5probeの計7件、Draft/Share呼出なし。

録画原本は専用WTの`tmp/hirano474-evidence/browser-stage-b-1/continuous-run.webm`。1ページの連続recordVideo、1280x800、90.84秒、再生時間進行/映像サイズ/errorなしを確認。結果JSONは同ディレクトリ`result.json`。これはRun接続前半だけで、保存/復元/共有を通した最終動画ではない。再実行補助は`tests/helpers/hirano474-seisaku-run-browser.mjs`（loopbackだけ許可）。動画はGitへ追加しない。

親から共有clientの選択園束縛・受付後認可確認失敗時の未確定キー維持・コピー順の既知指摘を受領。472が修正中。新固定版の明示受領前に移動先端はmergeしない。旧2bの結果を新修正版や最終境界の合格へ流用しない。最終verify/独立2レビュー/最終head CI/保存までの連続録画は未達。IssueはIn Progress。

## Stage B後半の固定統合と不足

上流PR120の新固定`2ee17759bfd3067d7985f94784edc38deedd91b1`を通常merge。merge `0af7564e56c76cb4a35fb186c5284d7c9ab5c677`、両親`f3dab83ea49ad4ce6276e59b9a0ed07b89a1374a`/固定2ee。21ファイルの共通保存・版・共有API/部品/DB等を取り込み、固有の共有ファイル編集はなし。旧previewを停止してからmergeした。

2ee取り込みheadの型検査成功。`--check --port=5474`はexit0、sourceVersion.head=0af7564/dirty=false/Node24。自担当環境で3機能の原文不変、空欄/空白/改行の保存・明示版・復元・snapshot固定・解除・409・各1creditと5状態を確認。原本は`tmp/hirano474-evidence/stage-b-persistence-http-0af7564.log`。製作Run `4eb893bd-d526-4fba-aa77-099bc54b97b8`、Draft `945cbe12-8e48-40ec-b8fa-3172139e14fc`、revision5、version1、snapshot `1e6e0ebd-4b24-409c-b8d9-b8c76bcf03fd`。

既存9項目の生成前手動編集を共通editorへ渡す初期値契約、未保存変更を離脱確認へ通知する契約が不足していたため、HIRANO-474へ具体的要件をコメントし読戻した。親が472へ集約済み。本文を二重保存する独自editorや、推測のpropsは作らない。親から次の固定契約を受領してから接続する。Session一時通信障害を未認証とする共通clientの追加修正も472が対応中。

通常固有route fixtureで同じRun/Draft/SnapshotをD1へ直接照合するには、--common-uiと独立したローカル証拠dumpが必要（現2eeは終了時dumpが--common-ui内）。公開debug APIは不要。これもIssueへ記録・読戻し済み。

Draft PRは https://github.com/dooochi8/minori_v2/pull/121 （main向け、attach済み）。旧head f3dab83のCI39025901530はai-results-modelの旧上限期待で失敗し、原本を`tmp/hirano474-evidence/ci-f3dab83-failed.log`へ保持。2eeでその修正は取り込んだが、旧CIを成功へ読み替えない。

追加の製作専用HTTPシナリオは`tests/helpers/hirano474-seisaku-content-http.mjs`。実行結果は別途記録する。20版、復元/自動保存/共有の版非消費、snapshot固定、409、別園/本人/未所属/Sessionなしを対象にする。

## 製作専用HTTPの中間検証

head`fea947b9713247a867f05ed979841055fa0a0844`、dirty=false、Node24。`hirano474-seisaku-content-http.mjs`はexit0、52リクエスト。原本`tmp/hirano474-evidence/stage-b-content-http.log`、JSON`content-http-fea947b/result.json`。

- Run`090d85a6-97ca-4a96-9fd3-3c4b3ca0c82b`、Draft`b6c9adce-a274-47d3-b1d0-82e78d5505db`。21回明示保存後の版は21〜2の20件。
- 版2復元でrevision24、版1は期限整理後404。自動保存/復元/共有で版数が増えない。
- snapshot`b6786f30-cb06-4546-9f4f-ba0df73b431f`は後のDraft編集で変わらない。stale保存/stale共有は409、現在値を上書きしない。
- 別園404、別本人Draft404/Run403、Sessionなし401、園headerなし400、未所属園の共有404、管理者限定のmember閲覧404、共有解除後404。拒否応答に本文なし。最後のRun取得で原AI文字列がbyte同値。

この試験は実HTTPであり、同じRunのD1直接取得や実ブラウザの代用ではない。共通clientのSession一時障害修正は次固定版待ち。

呼出側ではstate.kind=acceptance_unknownのとき旧本文と操作を即時に隠し、コピー成功の古い表示も無効化する修正を追加。型検査と製作22件は成功。

保存通し録画補助`hirano474-seisaku-persistence-browser.mjs`と境界補助`hirano474-seisaku-boundary-browser.mjs`を準備（構文のみ確認、未実行）。後者は実200を取得して遅延させ、園変更/Session401後に旧コピーと本文が復活しないことを確認する。受付202後のfixtureの実503、pendingキーのreload維持、別本人/非所属、409時の両編集保持も対象。未受領propsは呼んでいない。


## Stage C 固定契約の統合

親が中継した上流PR120の固定head `f50aaf8fd5466d91229ec7865f2702e952b06fe8` だけを通常mergeした。merge `e1eb754765d26fa047a15ad7c5fc7ba971f7a39a`、両親 `111e869a9f6f7c6a7f3e049143f3f93a86b545df` / 固定f50。15共通ファイル、競合なし。実差分と両親は専用証拠manifestへ保持する。上流は未merge、親の限定checkpointであり総合Shipping PASSではない。

保存部品のtarget/initialDraft/onChange/copyFields/fieldLabels契約を実型で照合。生成前だけローカル9欄を持ち、成功後の編集/自動保存/明示版/復元/コピー/共有はPersistentTextEditorを唯一の正本にする。通知の読取snapshotは同一targetのみ採用し、未保存の離脱確認と再生成時の明示引継ぎに使う。保存済みdirty:falseも再生成の保持対象。初期seedは送信操作が完了した後に観測した認可済み新Run IDへ束縛し、別targetへ流用しない。reloadは認可Runのresult.referenceで既存Draftを開き、既存値をseedで上書きしない。

旧head111のCI39026736683の共通試験2件失敗は原本保全済み。f50の共有owner修正を取り込み、474で共有試験を改修しない。旧CI失敗を成功へ読み替えず、最終headでverify/CI/独立2レビュー/同一DB連続録画を取得する。

最初の固有UI実測head7545e42は生成前タイトルseedを失い、AIタイトルへ戻ることを実ブラウザで再現。原本 `stage-c-browser-1.log` / `browser-stage-c-1/continuous-persistence.webm` を保持し成功にしない。hookの受付Promise完了直後はRouterのRun ID反映前だった。URLを直接読む処理を削除し、操作activationを保持した上で、共通hookが認可済み新Runを観測した時だけseedを発行する。別履歴移動やunmountはactivationを破棄する。修正版の連続録画で再検証する。

ccd65cdの独立レビュー2本は、既知の受付拒否での未保存編集喪失、Run履歴移動の確認迂回、raw popstateによる離脱取消時の値消去、生成前4097文字seedの修正不能化を指摘。全て採用する。受付中の同Run editorはdisabled fieldset内でmountを維持し、既知拒否では同targetの編集正本を残す。内部生成のPUSHだけを離脱確認から除き、Run/園locatorの履歴移動は確認する。破棄確定まではsnapshotを消さない。生成前9欄はcodepoint上限を検査し、超過欄を表示して編集を保持。最終版の2レビューを改めて取得する。

ccd65cdの録画2回目はfixture起動前接続拒否、3回目は25秒の待機上限超過で未完了。3回目の同DBではRun910b799e-e135-49d4-8565-ab4739e4a7aeが生成開始後22秒で成功・1credit、Draft未作成。原本を保持し成功へ読み替えない。fixtureはstop改行で正常dispose/exit0。待機は実HTTP readyを確認し、重い使い捨てD1での待機上限を90秒へ変更する。製品の制限は緩めない。

## Stage E highでの失敗切分けと読込境界

最新root turn_contextはgpt-6.1-sol/high、turn01a149c4-bd42-7562-833e-4631275d291c。旧xhigh証拠は履歴として保持する。固定2f0で通常画面の生成前seedは34.8秒で一致。旧90秒timeout時も同D1には正しい9欄があり、生成完了48秒・Draft作成は期限直前だった。旧失敗を成功へ読み替えない。

保存済みRunのreload後、実Draft応答を保留して入力・確認すると再生成ボタンが有効になることを再現（stage-e-loading-red.log、regenerateEnabledWhileDraftLoading:true）。同targetの共通editorがreadyであることを表示と送信直前の両方で確認し、loading/unavailable中は再生成を止める。読込再試行後の現在値を保持する境界を追加。小さいconsumer内条件変更なので親が実装し、独立調査と最終2レビュー・実ブラウザ回帰で品質を担保する。共有契約を変えないためarchitectの比較パネル/別workerへの分割は行わない。

脚本のresponse.jsonが遷移後に本文を取得できないエラーも別途観測した。応答到着時に本文を収集するpromiseへ変更し、再現を取り直した。使い捨てD1の複数認可を含む待機は180秒まで許容するが、製品の上限・検証する値・認可条件は変えない。

受付後の初回Run GETだけを通信abortすると、reload後に手動タイトルがAI原文へ戻る別欠陥を実画面で再現（Run101e3b6a-7866-4152-b851-29e68f67a224）。これは未修正。共通hookに既知Runの再観察APIと、認可済み受付runIdを戻す契約が必要とHIRANO-474へ記録・再取得した。472の単独ownerを維持し、consumerへの観察複製やURLトークンの迂回は作らない。親が検証済み固定契約を中継してから接続する。


## Stage E 通し実測とStage F固定379統合

head5ef814b/clean/Node24の未収集方式では境界8/12成功、3件CDP本文取得失敗、1件はコピー処理完了前の画面でclipboard不一致。失敗原本はstage-e-unbuffered-run-manifest.jsonへSHA付きで保全する。成功へ読み替えない。

検証脚本だけで実HTTP応答をroute.fetch一度→body収集→同status/bodyでfulfillし、CDP本文取得競合を回避した。偽応答・認可迂回・追加POSTはない。追加診断のwriteText wrapperは実APIへ委譲し入力/完了を観測しただけで、製品や共有sourceへ入れていない。コピーの検証は認可後の操作完了と保存状態の確定後に実clipboardを読む。

同5efの通常routeで非先頭園empty-garden、入力→確認→生成前手動seed→9欄編集→明示版→reload→版復元→全体と9欄個別copy→共有flush/snapshot固定→21回明示保存/20版上限→共有解除→再生成/再読込保持を通過。初回Runf06a4c8b-6932-4216-b9f3-0985c20d4a89/Draft61ecdae0-d148-4780-8a6d-0251e2b2b20b、再生成Runf1854a06-bdfa-4949-aa92-e2897ddb4e72/Draft2b40fdea-dae0-42c3-b0e6-6800e6e398b6、snapshot54073879-7236-4180-a2b8-fc205d792fa8、POST2回。連続録画98.4秒/1280x800/currentTime1.010046/errorなし。390px overflowなし。

同fixtureのstop改行→6表dump→disposed:true/exit0後、Run/parent/園/Draft/最終9欄/原AI/snapshot/revoke/版20/HTTP52のrevision/Provider18/各1creditを照合。原本stage-e-fixture-2-d1.json、結果stage-e-buffered-green-manifest.json、動画browser-stage-e-buffered-persistence-1/continuous-persistence.webm。コピー追加入力も実writeTextへ渡った値とclipboard一致。これらは旧5efの有効範囲であり、新版や受付後Run読取失敗の回復を証明しない。

親が許可したPR120固定379cac68e27dad4760963c0b9e1de3287628086aだけを通常merge。commitbc087c77b208963408535f21035a39ad29e390d5、両親5ef814be9b758e00e3179490d21494c595284935/379。共有4パスのblob完全一致、固有17パスblob保持、競合なし。stage-f-379-merge-before/after.jsonと全diffに固定。上流のClipboard失敗と保存の独立契約を採用し、通常製作routeで取り直す。受付後Run GETの再観察とreceipt契約は依然未受領であり、共有single ownerを維持する。

固定379の通常製作routeへClipboard NotAllowedError回帰を追加。実認可Draft GET後のwriteTextだけを拒否注入し、入力継続/自動保存/版非消費/reload保持/余分なRun POSTなしを確認する。OS権限UI拒否とは区別する。実測結果は次固定版へ記録する。


Stage F head71edd79/cleanで型・lint・製作/共有editor/IndexedDB関連48件・通常client build成功。通常製作routeの保存通しは新版でも成功し、80.84秒/1280x800/currentTime1.021755/errorなし。Run3c8da521-4474-4a1d-8a4a-f73ebf238782、再生成Run4997667e-ae01-480f-b642-cd3ab9d3c06b。stop改行→同D1で9欄/Run親子/Draft/原文/共有/20版/Provider7/credit7一致→正常dispose/exit0。原本stage-f-persistence-green-manifest.json。

13境界は受付後認可503のpending維持、園/Session401遅延200排除、現在入力copyまで4件を完了した後、context終了で実応答bodyがdisposedとなる検証側の未捕捉例外で中断。suite成功にしない。stage-f-boundary-harness-failure.jsonと全logを保持。終了フラグ後の破棄だけを吸収し、通常実行中のtransport失敗は記録してcaseを不合格にする。製品source/判定値は変えず、境界のみ取り直す。保存通しは同じ製品/設定/入力/受入条件で、変更はhelper終了処理だけのため再利用する。

HTTP52の5ef証拠も、5ef..現headでAPI製品/packages/HTTP脚本が不変であることを確認してAPI範囲に限り再利用。新shared editorのコピー拒否回帰や受付GET回復の代替にはしない。


Stage F head775321e/clean/Node24の通常route13境界は全件成功、transport失敗0。受付後認可503でpendingキーreload維持/POST1、遅延した実200の園/Session/別本人排除、現在入力copy、未所属拒否、Draft loading/unavailable時再生成禁止、Clipboard NotAllowedError後も編集/autosave/reload、POST400時未保存保持、履歴取消後の保存済み再生成、dirty履歴破棄、4096codepoint、revision409の両値保持を確認。

同fixture stop改行→6表D1 dump→正常dispose/exit0。コピー拒否Runb35dcfd5-670d-407b-bcce-e78da1256551/Drafte9ea557c-b8f8-426c-8d7f-553e668496b3はrevision2/Version0/末尾空白込みtitle一致。Draft読込回復・履歴取消後再生成・emoji4096の保存値も一致。Provider16/各1credit。原本stage-f-boundaries-green-manifest.json、stage-f-fixture-2-d1.json。受付後Run GET unavailableの回復は13件へ含まれず、依然共有retry/receipt契約待ち。prepared脚本stage-f-accepted-recovery-scenarios.mjsは未実行。


## Stage G/H 固有の破棄・離脱修正

Stage G head43aba1b3138d824a7b52a3cc3c7629ce602e719eでpnpm verifyはexit0。基本518/API364/DB15、全897件、fail/cancel/skip 0、lint・境界・型・通常web/worker build成功。同headのCI39035906061もcompleted/successを再取得した（https://github.com/dooochi8/minori_v2/actions/runs/39035906061）。原本stage-g-verify.log、stage-g-verify-result.json、stage-g-ci-success.log、stage-g-ci-success-manifest.json。旧失敗は保存したまま、新版の成功へ読み替えない。

独立レビューで採用した固有P2を2件修正した。1件目はrefused/failed後に履歴移動の破棄を確定しても旧手動本文が戻る問題。回帰2e2049eで両方red、43aba1bで本文・条件・確認・copy・handoffを破棄時だけ消去し、15境界green。同fixtureのstop改行→6表採取→dispose/exit0、Provider20/Run20/result16/Draft15/版0/共有0/quota20を照合。最初のred fixtureはstdin閉鎖で正常stopできず、所有PIDを確認したSIGTERMのexit143であり、D1/dispose未確認を成功扱いしない。

2件目はrefused/failed後に生成条件をすべて空にすると、未保存handoffの離脱確認が出ず失う問題。固定43で両方redを実画面・同D1で再現。回帰cc44935を先行し、2712237e2adad1c7c84ae7cad76cb35a2c626718で同Runのhandoffを共通editorの同target ready通知まで離脱確認へ含めた。ready後は既存editorDirtyへ委ね、保存済みseedを永続的な未保存扱いにしない。小さいconsumer内条件変更なので親が実装し、別worker/architect比較パネルへの分割は行わず、固定入力の独立2レビューと実ブラウザで品質保証を維持する（stage-h-handoff-guard-plan.md）。共有source変更なし。

修正後の型・lint・関連48件・通常client build成功。通常routeの17境界は、最初の16件成功と履歴取消1件の取り直し成功を合わせて確認した。追加2件では、条件空→園切替取消→同Runのseedを再生成へ引継ぎ保存、条件空→破棄→本文消去、保存ready後は余分な離脱確認が出ないことを確認。最初の履歴取消は製品判定前にCDPの応答本文取得が遷移で失敗したためsuite全体はexit1のまま保持する。検証脚本が実route.fetchで収集した同一status/bodyをWeakMapに保持し、ブラウザ遷移後もその実本文を読むよう修正。診断途中の関数scope誤りも原本へ残し、修正後の履歴取消は成功した。製品・認可・受入値・POST数の条件は変更せず、偽本文を作らない。原本stage-h-boundary-first-failure.json、stage-h-boundaries-1.log、stage-h-boundary-retry-1/2/3.log。取り直しはhelperだけdirty、製品271と同一。各成功caseのtransportFailuresは0。

2712237の同一固定snapshot386files/diffSHA8d133d5216650789208267c2c9a407e0758adc75e9d8c01492d1661f2f508275をgpt-6.1-sol/highのexplorer2本へ独立提示。両方完了後に統合し、追加consumer指摘0、両者とも既知P1の受付後GET回復未達だけを指摘した。実turn_contextのモデル/要求effortをrootが照合（stage-h-review-model-receipts.json）。相互回答は共有していない。同モデルのためプロバイダー多様性はなく、内部推論深度やOS強制read-onlyは保証しない。読み取り限定の全tool logを監査した。原文stage-h-review-1/2-raw.json、統合stage-h-review-decision.json。

受付成功後の新Run初回GET unavailableで手動seedが失われるP1は未解決。固定379には既知RunのGET観察だけを再開するretryObservation等と、認可済み受付runId receiptの契約がない。共有owner472から親経由の検証済み固定契約を待つ。consumer独自GET/poll・URL本文・本文Storageによる迂回を作らない。初回/再生成で実202→初回GET通信abort→同Run再観察→seed保存/reload保持→余分POST0のシナリオは準備済み・未実行。Draft PR121/In Progress、production runnable:false、実Provider/実費/公開なしを維持する。


Stage Hの通常route通しも成功。非先頭園empty-garden、生成前seed→9欄編集→明示版→reload→復元→全体/9欄copy→共有直前flush/snapshot固定→21回保存/20版→共有解除→再生成/reload保持、390px overflowなし、生成POST2回。Run90cba8db-46b4-4612-a134-04e6bda9d125 / Draftcc0558e0-1773-49d2-bace-e71dc12db8fe、再生成Runc9618dc4-8916-4926-b580-5b6905e5d19c / Draft0fa5d2a2-6beb-4bd5-b073-4c584d413501、snapshot8fb74ecc-c239-4cc7-8eb3-04f614298d5f。同fixtureのstop改行で6表採取、disposed:true/exit0。Run26/result22/Draft21/版20/共有1/quota26、Provider26。通しの親子Run・園・9欄・原AI・snapshot本文/解除・20版と、境界の拒否/失敗・取消後再生成seed・コピー拒否後末尾空白・4096emojiをD1で照合した。検証script診断の余分なRunも同DBに含め、通しのPOST2とDB全26を混同しない。

新連続動画は83.44秒/1280x800、currentTime1.016161/errorなしを実playerで確認。絶対pathは `/Users/norihitohirano/.codex/worktrees/hirano-474-seisaku-flow/minori_v2/tmp/hirano474-evidence/browser-stage-h-persistence-1/continuous-persistence.webm`、SHA-256 `efa2311a0c193394f93fd2105fb5c514d08b1dfb95434dd668ec2c7e845acb87`。録画はGitへ追加せず、親の配信添付枠待ち。原本stage-h-ui-green-manifest.json、stage-h-fixture-1-d1.json、stage-h-fixture-1-stop.json。browserの開始時head2d38696/dirty:trueは検証helperだけの変更であり、製品apps/packagesは2712237から不変をgit diffで確認した。fixtureは2712237/clean。最初の16成功＋取り直し1成功の合計17を保持するが、最初のsuite exit1を全件exit0へ書き換えない。

最終checkpointでは製品2712237の独立レビュー・実画面証拠を、製品不変の範囲で再利用する。新しいdocs/helper checkpointの全体pnpm verify/CIは別途実行し、結果と固定headを担当Issue/PRへ記録する。共有回復P1と実Provider等の元Issue残条件があるため、全体検査成功だけではDone/In Reviewにしない。


## Stage I — 共有固定A/B/Cの受領と通常製作画面の実証

2026-10-17〜18 JST。PR120の検証済み固定`5b7dd69f64b0f734231998a70fd46c68173aedfa`を正式受領し、通常merge `0e8487d15f16c519fb446020cb8a5937ade0cd55`で統合した。共有10pathのblobは上流と一致し、共有sourceは編集していない。moving headは取り込まず、base mainと製作固有差分を維持した。旧Stage Hの「契約未受領」はこの受領により解消している。

A: editorの同target通知内で最新state/refを同期保持し、ボタンとhandlerの両方でreadyかつoperation:nullを要求する。autosave/save/restore/copy/share/revoke中は再生成と旧Run移動を拒否する。共通editor内のcopy/autosave中の追加入力は維持する。

B: 手動9項目は同期onAcceptedのreceipt.target参照へ束縛する。ready.targetの参照とartifact referenceが一致する有効製作結果だけを新Draftのseedへ渡し、既存Draftを優先する。observation_failedでは引継ぎを保持し、共有retryObservationだけで現在targetのGETを再開する。独自GET/poll、URL本文、本文Storageは追加していない。予定PUSHの例外は送信元URL・client・園・宛先Runを厳密照合する。保存ready・dirty:false・operation:nullと同receipt/artifactを確認したらhandoffを解放する。

C: 正規quota_rejectedの初回/再生成で本文を保持し、explicitだけ明示再試行できる。storage_blockedは閉鎖を維持する。POST前storage_unavailableは固定案内・POST0・入力保持とし、保存設定復旧後に明示再試行できる。未知429・異常本文・後段認可失敗は受付不明として閉じる。

独立設計2候補とcross-judgeで局所reducer案を採用し、参照束縛と予定URL遷移の制限を組み合わせた。主担当が小さい固有変更を一貫して実装し、独立2設計・judge・独立2レビュー・実画面/D1で品質保証を維持した。実装レビューで、実409後の未保存消失と、保存済handoffが取得失敗後に未保存へ戻る経路を検出し、それぞれ通常画面のredを保持して修正した（9b5fc49 / a239706）。未保存状態は操作可能性と別に同editor targetへ保持し、破棄・保存成功・対象変更・認可失効で解除する。最終固定snapshotのレビューは読取ログ・実モデル・要求effortも監査し、結果をPR/Issueへ記録する。OS強制read-onlyや内部推論深度は保証しない。

製品固定`a239706569f267e26fb644891affc9bef8d1ff1f`、検証helper固定`2f8283c133647dfaa5fc0c504883866b85710573`。両者間のapps/packagesは不変。Node24.11.0、専有headless Chromium151、通常`build/client`を使い、共通合成UIで代替していない。通常23境界の全件exit0、transportFailures0。同じD1で非先頭園・手動seed・9欄編集・明示版・reload・復元・全体/9欄copy・共有時flush/固定・21回保存で20版・解除・再生成/reload・390pxを通し、生成POSTは2回だった。

| 受入条件 | 通常画面とデータの証拠 |
|---|---|
| 初回/再生成の実202後、新Run最初のGETだけ失敗 | 明示GET再確認で同園/Runへ9項目保存・reload一致、追加POST0 |
| 6操作中の制御 | 実200/201を保留し、再生成/強制form submit/履歴/強制破棄を拒否。復元完了後の最新値だけを引継ぎ |
| 利用枠1、成功1回後の実429 | quota4条件全件exit0。拒否前後の同D1全10表・全行が完全一致、Provider1→1、Run/予約/credit増加0 |
| 未知429/異常本文/後段Session401 | 受付キー保持、Run URL/editorなし、追加POST0。異常応答は実429の配送境界だけへ注入 |
| 認可・遅延応答・競合 | 別園/本人/Session401後の実200を適用せず、実409でlocal/server両値を保持。Clipboard拒否後の編集保存も継続 |
| 破棄と保持 | 拒否/失敗後の取消は保持、確定破棄は本文/条件/通知を消去。条件空の未保存handoffは確認し、保存ready後は余分確認なし |

同fixtureはstdin stopで全10表をローカルファイルへ直接採取し、disposed:true/exit0を確認した。Run32/result28/Draft27/版23/共有2/予約32/balance4/receipt64/ledger60/quantity32、合成Provider32。成功28件だけ各1credit、拒否/失敗4件は0。通しの主Draftは20版（2〜21）で、版の9欄と保存者、Run/Draft/共有の本人・園、受付後回復/復元/6操作後の9欄、原AI不変、snapshot固定・解除を照合した。全DB件数と通しPOST2を区別する。

通しRun `ec0913f8-4513-4786-a389-3db0c23e7062` / Draft `444becf5-ea12-473a-be7e-eda6b55a359e`、再生成Run `35a758ab-d74a-42ba-ae7b-1939e7b47eb6` / Draft `faa3f05e-130c-413d-b21c-b531eeac059b`、snapshot `9382e8cd-02a0-4a57-8a61-814a984326e1`。原本は専用worktreeの `tmp/hirano474-evidence/browser-stage-i-captured-boundaries/result.json`、`browser-stage-i-captured-persistence/result.json`、`stage-i-final-normal-capture.log`、`stage-i-final-normal-d1.json`、`stage-i-captured-d1-checks.json`。quota別D1は `stage-i-final-quota-baseline-d1.json` / `stage-i-final-quota-final-d1.json` / `stage-i-final-quota-compare.json`。

最終連続動画は80.68秒/1280x800、終盤currentTime78.68を専有playerで実再生しerror:null。絶対path `/Users/norihitohirano/.codex/worktrees/hirano-474-seisaku-flow/minori_v2/tmp/hirano474-evidence/browser-stage-i-captured-persistence/continuous-persistence.webm`、SHA-256 `c1316c40bb98f00140b95777e71f13ad050a8339a315375dd529d446b2edc558`。`stage-i-captured-video-ready.json`に同D1・Run/Draft/共有IDと再生値を記録した。動画はGitへ追加していない。PR配信添付は親のGUI枠での確認が必要。

旧red・脚本のlocator/応答取得/園再選択の失敗、stdin終了失敗、取得上限で欠けたD1出力は原本を保持した。欠けた出力はJSON parse可能でも完全なD1証拠へ使わず、全量保存方式で通常23境界と通しを再取得した。復元し忘れた旧破棄4条件はhelperへ戻し、全23件へ含めた。HTTP52項目だけは、5ef814b以降のAPI製品・packages・専用HTTP脚本が不変である実差分と同入力/環境を確認し、その限定範囲で再利用する。新UI/quotaの証拠へ代用しない。

この文書を固定した最終headでpnpm verify・CIと独立2レビューを実施し、結果・原本hash・未解決事項をPR121とHIRANO-474へ記録・再取得する。production runnable:false、実Provider/実費/公開/本番/実機の確認は未実施であり、元IssueのDone条件は残る。PRはDraft、IssueはIn Progressを維持する。
