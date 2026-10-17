# HIRANO-478 指導要録の接続・検証計画

## 作業版と所有範囲

2026-10-17 JSTに担当Issueを再取得し、Team `hirano`、Project `minori_v2`、状態 `In Progress` を読戻し確認した。

- 開始版は `f1cd4a7e20744ae11987ff207c2eeee55da2e3b9`。
- 専用worktreeは `/Users/norihitohirano/.codex/worktrees/hirano-478-youroku-flow/minori_v2`。
- ブランチは `codex/HIRANO-478-youroku-flow`。
- 共有checkoutのmainは `30e886e719f2253e6b7b55176031fda7f1c91fac`。共有checkoutには書き込まない。
- 対象は `youroku-compose`、`routes/youroku.tsx`、固有の実行関数・contract・試験・本検証記録だけ。
- 共通API、client、shared-form、DB、index、manifest、依存、lockfileはHIRANO-472の所有範囲。変更しない。
- 上流のPR、branch、base、head、契約、fixtureと通常mergeの指示を親から受領してから接続する。未受領の契約は推測しない。

## 着手時に確認した経路

`routes/youroku.tsx` はSessionと園情報を確認する。本人IDと選択園IDをkeyにして `YourokuComposeForm` を分離する。現状の園選択はreloadを越える復元経路に接続していない。

`phases.ts` は入力検証、個人情報確認、未公開案内だけを扱う。`components.tsx` の生成ボタンは無効で、Run受付、結果GET、Draft、Version、ShareSnapshotには接続していない。3項目の手動編集はメモリ内に保持され、入力へ戻っても消さない。園変更・Session変更では破棄する。コピーの遅延応答はattemptを無効化して捨てる。

`parseYourokuInput` は学年とエピソードを必須とし、前年度記録を任意で受ける。`yourokuInputToWire` は `prior_record` を扱う。`executeYouroku` はこの型と既存Promptを使い、Providerを1回だけ呼ぶ。`parseYourokuOutput` はJSONの `draft`、`cautions`、`revision_candidates` を区別する。空、schema_invalid、refused、failed、acceptance_unknownを成功へ変換しない。

既存Fixtureは5件。全年齢、前年度記録あり・なし、具体的な材料不足を含む。現段階で件数を増やすためだけのFixture追加はしない。既存Schemaと型を維持する。

## 要件と検証の対応

正本は `docs/requirements/v0.7/01-product-requirements.md`、`03-data-architecture.md`、`04-api-contract.yaml`、`05-ai-feature-specs/core6.md`、`09-change-log.md`、`11-requirements-traceability.md`。

| 要件 | Test ID | 検証する振る舞い |
| --- | --- | --- |
| REQ-APP-01 | T-APP-01 | 指導要録の専用入力・結果を表示し、他機能の本文と混在しない |
| REQ-APP-02 | T-APP-02 | productionのrunnable:falseと通常受付拒否を維持する |
| REQ-APP-03 | T-UI-01 | 入力、確認、実行中、構造化結果、編集、保存、コピー、共有を実ブラウザで操作する |
| REQ-APP-04 | T-SAFE-01 | 人の確認前は下書き・未確認。提出済み表示と自動提出を作らない |
| REQ-CONTENT-02 | T-DRAFT-01 | AI原文を不変にし、編集を保持。明示保存だけが直近20版を作り、409は成功にしない |
| REQ-CONTENT-03 | T-SHARE-01 | 確認時の編集本文をsnapshotに固定し、原入力・Promptを含めない |
| 指導要録固有 | T-FEAT-06 | 文案・注意点・修正候補を1回生成で返す。不足を明示し、未入力の成長・診断を足さない |

## 接続前に固定する条件

1. 型付き入力 `grade`、`episode`、`prior_record` を受け、既存 `executeYouroku` を呼ぶRun受付。再生成は新Runであり、同一操作の二重受付を防ぐ。
2. 成功時の認可済み結果GETが3項目を損失なく返す。settlementがreconciliation_pendingでも、確定したsucceededの本文は仕様どおり扱う。empty、refused、failed、受付不明、処理中、通信失敗を分ける。
3. 不変のAI原文と編集下書きの対応。3項目を保存・版・共有で損失なく復元する共通契約。文字列の見出し分割で復元しない。人の編集で空欄にした項目や改行も復元し、生成出力の必須検査を編集下書きへ誤用しない。
4. 本人・園・feature・Runに結びつく復元方法。reload後も複数所属の非先頭園を保持する。URLに本文を入れない。
5. Draftのexpected_revision、明示保存、版一覧、復元、共有snapshotの契約。競合409の後に保存・共有成功と表示しない。
6. 通常の本番manifestを緩めず、ローカルserver-owned注入でだけ利用可能なMock fixtureとHTTP起動手順。ブラウザからProvider選択や公開許可を注入しない。

## 設計の選択

データの中心は既存の `YourokuInput` と `YourokuDraft`。文案と校正2項目は常に別の欄とし、自由テキスト1本を見出しで再分割しない。

共通の型付きcontrollerを固有入力・編集欄から呼ぶ案と、共通の結果panelへ固有rendererを渡す案を比較する。472の確定契約を受領後、認可・復元・保存の状態を二重に持たずに済む案を選ぶ。現在はどちらの共通APIもあるものとして実装しない。新しい共通exportが必要なら、具体的な入力と期待を親へ報告する。

## 工程と分担

poteto-modeのFeature playbookを適用する。

- [x] `how`で既存経路、型、固有試験を確認する。独立読取調査も実施する。
- [x] `architect`の設計比較を実施し、Stage B前半の接続形状を確定する。保存側は次の固定契約受領後に決める。
- [x] 最初のゲートはIssue再取得、専用worktree、入力SHA、所有境界、モデル記録の照合とする。
- [x] 独立作業は固有要件・試験・録画手順の準備とする。接続コードは上流契約受領後に進める。
- [x] 共通の可変状態は472だけが所有する。担当固有の変更は本worktreeへ隔離する。
- [x] 最小分担は固有consumerの一担当と読取調査。既存の四担当へ分かれているため、固有実装を再委譲しない。
- [x] 親が許可した固定2b版を通常mergeし、固有consumerの生成経路だけを接続する。保存経路は未接続。rebaseは行わない。
- [ ] 対応する実HTTP、ローカルD1、実ブラウザを検証する。
- [ ] 同一の固定headと受入条件を、別contextの独立2レビューへ渡す。相互の回答は渡さない。
- [ ] 指摘修正、最終 `pnpm verify`、通常push、PR作成、attach、最終head CIを確認する。
- [ ] Linearへ成果・未達を記録し、In Reviewと同じIssueの読戻しを行う。

`search-first`は新依存を増やさず既存実装を再利用する方針に適用する。`security-review`は本人・園・Sessionと遅延応答の境界へ適用する。UIは既存の書式を維持し、装飾のためのアニメーションを加えない。共通基盤に不足があっても、固有側のMock storeで補わない。

## 実動作の証拠

連続録画は入力、個人情報確認、Mock生成、3項目編集、明示保存、reload、同園・Run・編集内容の復元、コピー、共有snapshotの順で行う。録画前に自チャットでGUI利用予定を報告し、親の調整を待つ。動画はGitへ追加しない。

証拠には対象SHA、本人、非先頭の園、Run ID、Draft ID、revision、保存Version番号と本文、ShareSnapshot IDと本文、コピー値、Provider呼出数、Run受付POST数、台帳消費を対応付ける。再生成と入力へ戻る操作で既存の編集を黙って消さないことも照合する。共有、復元、自動保存の前後で版数が増えないことを確認する。

否定経路は別本人、別園、非所属、Session401、遅延した旧200、revision競合409、empty、refused、failed、受付不明を含む。表示から旧本文と旧操作が消えることを確認する。

## 実行環境

本チャットのruntime記録 `rollout-2026-10-17T19-03-20-01a14950-e52c-7d82-b83f-813f383075ba.jsonl` のturn_contextから、model `gpt-6.1-sol`、effort `xhigh` を照合した。これは要求設定の記録であり、内部推論深度の観測ではない。native子にも同じmodelとreasoning_effortを明示する。read-only役指示をOS強制サンドボックスと呼ばない。

Nodeは `/Users/norihitohirano/.nvm/versions/node/v24.11.0/bin` をPATH先頭へ指定する。install、実行検査、ローカルfixtureは専用worktreeだけで行う。実Provider、実費、deploy、公開、本番データ変更、外部送信は行わない。実AI品質、本番のrunnable化、iOS実機は元Issueの残条件として記録する。

## Stage A checkpoint（2026-10-17 19:08 JST）

| 実行したコマンド | 結果 |
| --- | --- |
| Node24指定の `pnpm install --frozen-lockfile` | 成功。lockfile変更なし |
| Node24指定の `pnpm typecheck` | 成功。既存のenvFile非推奨警告あり |
| Node24指定の `node --test tests/youroku-*.test.mjs` | 17件成功、失敗0、skip0 |

この17件は現行単体・静的UI検査であり、実HTTP、D1、通しの実ブラウザ成功を示さない。`pnpm verify`、接続後の独立2レビュー、CI、連続録画はまだ実施していない。

独立読取担当は既存の入力→Prompt→Provider1回→3項目の出力型と、未接続のUI状態を確認した。担当の自己申告ではランタイム記録未取得だったが、主担当が `rollout-2026-10-17T19-05-10-01a14952-9158-75e2-b4bb-b987fd89ae76.jsonl` のsource親IDとturn_contextを照合し、model `gpt-6.1-sol`、effort `xhigh` を確認した。これは最終差分の独立レビューではない。

親へ渡す具体的な依存は、472の検証済み固定SHA、PRとbase、型付き入力と構造化結果のclient、DraftとVersionとShareSnapshotのHTTP契約、本人・非先頭園を保つ復元方法、ローカル専用fixture起動方法。これらを受領後、通常mergeと固有consumer接続へ進む。

## 全体検査の基準結果

Node24の `pnpm verify` はlint、workspace境界、型検査まで成功し、基本試験495件中494件成功・1件失敗で終了コード1となった。API試験、DB試験、buildへは進んでいない。

失敗は `tests/offline-draft-indexeddb.test.mjs:228` の `closing during a pending open settles the caller with storage_unavailable`。50msの期限を設けたPromise.raceで、期待する `OfflineDraftStoreError` の型検査が `false !== true` となり、試験全体は65.1msだった。タイミング依存の可能性はあるが、原因は未確定。共通の試験・実装は担当範囲外のため変更しない。

同じ版・環境で `node --test tests/offline-draft-indexeddb.test.mjs` を単独再実行すると20件成功・失敗0・skip0となった。単独成功を全体成功に置き換えない。接続後の最終headでも必須の全体検査を実施する。

未加工ログは専用worktreeの `tmp/hirano478/stage-a-verify.log` と `tmp/hirano478/stage-a-indexeddb-rerun.log` に保持する。Gitへ追加しない。2026-10-17 19:10 JSTのremote mainも開始SHA `f1cd4a7e20744ae11987ff207c2eeee55da2e3b9` と一致していた。

## Stage B前半の固定版と設計

親からPR [#120](https://github.com/dooochi8/minori_v2/pull/120)、branch `codex/HIRANO-472-text-persistence`、base `f1cd4a7e20744ae11987ff207c2eeee55da2e3b9`、head `2b0387147c1f9a438e044662137e9f4877d71124` を受領した。移動するbranch先端を使わず、この固定SHAだけを通常mergeした。merge commitは `6521dda102dbad467ee5d7f90511f886a9a5a76c`、両親は `9b7285deea0d8e7026da416a91af05820120bdef` と固定2b。上流差分19ファイルは共通担当の変更として保持し、自担当では編集していない。

固定2bで利用できる `useTextGeneration` と `selectTextRunGarden` を再利用する。Draft、Version、ShareSnapshot、PersistentTextEditorはこの固定版の実装対象外であり、文書内の将来例を実APIとしてimportしない。`executeYouroku({runId,body,provider})` の署名と一度だけのProvider実行は変更しない。

独立した読取設計2案を比較した。Aは原文と欄別の明示編集を分離するreducer、BはRun表示を派生値にして原文の取り込みを明示操作にする案。原文と編集のreducer、およびRunの派生表示を採用した。共通hookが受付・冪等性・polling・認可を所有し、固有側は3項目と確認段階だけを所有する。編集を空欄やAI原文と同じ値にした事実も保持するため、差分比較ではなく欄別の明示編集を記録する。再生成で未編集欄は新原文へ更新し、編集済み欄は保持する。全欄の原文への置換だけ確認付きの明示操作とする。

両設計担当は専用worktreeの固定 `6521dda` を読取限定で調査した。runtime `rollout-2026-10-17T19-26-00-01a14965-a517-7ab3-9d6c-15d2ddc25b06.jsonl` と `rollout-2026-10-17T19-26-09-01a14965-c8b3-7bc3-a0b8-8b7f182d0960.jsonl` のsource親IDとturn_contextを照合し、両者ともmodel `gpt-6.1-sol`、effort `xhigh` を確認した。最終差分の独立2レビューとは別の設計比較である。

## Stage B前半の検証経過

- 固定merge版のinstall、型検査は成功。固有接続後の型検査、lint、クライアントbuildも成功。既存の非推奨・将来flag警告は残る。
- 固有試験は23件成功・失敗0・skip0。新しい入力へ戻るボタンを既存の静的検査が誤って編集欄の一部として拾った失敗原本は保持し、検査対象をtextarea markupに限定して再実行した。
- 最初の固有型検査はunion型の絞り込み不足で失敗した。分岐を明示し修正後の型検査は成功。
- 固定2bの実HTTP／使い捨てD1確認はport 5478で成功。実行時版は `6521dda102dbad467ee5d7f90511f886a9a5a76c`、上流固定版は2b。3機能のsucceeded／settled、各1credit、HTTP本文とDB本文の一致、同一keyの追加受付なし、別本人403をfixture内で検査した。追加のrefused、empty、acceptance_unknown、failed、最大長の5状態probeも成功し、Provider呼出数は合計8。受付不明はoutcome未確定、reconciliation_pending、消費0として区別した。
- 指導要録Runは `2255e5a4-736d-49c4-8b04-c0cceb6dc282`、原文referenceは `local-result:2255e5a4-736d-49c4-8b04-c0cceb6dc282:e3b96c8b-0697-44aa-be62-8661cf7906de`。fixture check終了時にこのD1は破棄した。

未加工ログは `tmp/hirano478/stage-b-fixed2b-http.log`、`stage-b-baseline-typecheck.log`、`stage-b-code-typecheck.log`（失敗）、`stage-b-typecheck.log`、`stage-b-youroku-tests.log`（失敗）、`stage-b-youroku-tests-rerun.log`、`stage-b-client-build.log` に保持する。固定2bの既知CI失敗は上流担当が修正中であり、最終CIの合格とは扱わない。

専用IABタブとport 5478で合成アカウントへログインした。親からGUI枠の開始連絡を受領後、非先頭のさくら保育園で入力→個人情報確認→生成→構造化3項目表示→手動編集→入力へ戻る→再確認→再生成を操作した。初回Run `85b054db-b927-4f08-9b7d-00f194acb9db`、再生成Run `f8e145ef-43f9-45ce-bb37-72c039d3b68d`。文案 `保育者が確認した文案\n末尾を保持  `、注意点空欄、修正候補 `次回確認する事項\n  ` が再生成後も完全に保持され、新Runの原文へ切り替わった。DOMのvalueで改行と末尾空白も照合した。共有Chrome/nativeは操作していない。GUI解放可能を自チャットへ報告済み。静止画は `/private/tmp/hirano478-stage-b-generation.png`。これは中間証拠であり、保存以降の通し動画は未実施。

追加の固有HTTP補助 `tests/helpers/hirano478-youroku-http-probe.mjs --port=5478` でも指導要録を非先頭園 `empty-garden` で確認した。7Run（初回生成、再生成、refused、empty、failed、受付不明、最大長3欄各4096）と、それぞれ同一keyの再POSTが同じRunを返すこと、別本人／未所属園の403を検査した。初回 `c931bec2-a158-4685-8bcd-6636a747145b`、再生成 `4b4ea0d2-3009-48c1-8f4f-cb65de5e1bb5`。原本 `tmp/hirano478/stage-b-youroku-http.log` に固定版、fixtureとビルドのSHA256、レスポンス、exitCode=0を保持する。結果待ちとプロセス終了待ちを混同して停止を試みたが、その時点ですでに正常終了しておりkill対象は存在しなかった。失敗とは扱わない。この補助はHTTPだけを観測し、DB直接照合とProvider実呼出数は共通fixture checkの証拠範囲だけで扱う。

親から、472の新しい保存版について選択園の束縛、受付後の認可確認失敗時の未確定キー維持、コピー順を修正中と受領した。旧2bの境界確認を修正版の最終受入へ読み替えない。保存契約の次の固定SHAを親から受領するまで0eや移動中branch先端を取り込まない。

## Stage B後半への統合

生成部分を `af6e269ff4ad50f04c9a1a4ba17e5520dbec5776` へ固定し、旧port5478のプレビューを正常停止した。親からPR120の保存契約固定head `2ee17759bfd3067d7985f94784edc38deedd91b1`、base f1cd、branch `codex/HIRANO-472-text-persistence` と通常mergeの許可を受領した。この固定版だけを取り込んだmergeは `ae2be01aaf9bdf6fc018a410b97032a656bd58f9`。両親はaf6e269と2ee1775。上流差分21ファイル・6062追加/31削除を保持し、共通部品を自分では編集していない。上流はまだmain未merge。

契約正本 `docs/verification/hirano472-text-contract.md` と実装を照合した。全content APIの選択園header、本人/園/featureのDraft応答照合、mutation後の認可失敗でも未確定キーを残す制御は共通側の所有。修正前のHTTPログを2eeの最終証拠へ転用しない。

固有統合で必要な不足を自チャットへ報告した。2eeのPersistentTextEditorは内部の編集値を通知せず、次のartifactへの明示的な編集引継ぎも受け付けない。固有欄を二重の保存元にせず、再生成と移動確認を成立させるには、現在の型付き編集値の通知と、次artifactへの引継ぎ契約が必要。共通部品の代用品・独自修正は作らない。

独立workerへ、HTTPだけで指導要録3欄の保存・20版上限・復元・snapshot・競合・認可を検査する補助の制作を分割した。入力は固定ae2be01、repo読取限定、書込先は `/private/tmp/hirano478-content-http-probe/` のみ。サーバー起動・GUI・外部システムは担当させない。自分の固有画面実装と共通側の変更は委譲していない。

固定2ee統合版の `pnpm install --frozen-lockfile` と `pnpm typecheck` は成功。通常fixtureの `--check --port=5478` はsourceVersion head `11f46f4544cc42b28af901d55e7a3feafa78259f`、dirty=false、Node v24.11.0、終了コード0で完了。3機能の原文不変、編集保存、1版の明示保存、版復元の非消費、固定snapshotと解除、revision409、別本人拒否、3成功＋5状態probeを実HTTP／ローカルD1で確認した。指導要録Run `a1c289b8-0e9e-4d26-9ae9-5b7445556b59`、Draft `b6dc9f22-8b2f-4dd6-a15a-a3e958b8150d`、revision5、Version1、snapshot `ef89a76e-4289-4671-a924-00dbd0800f52`。編集値は文案空欄、注意点と修正候補に前後空白・改行を含む。Provider合計8回、成功各1credit。原本 `tmp/hirano478/stage-b2-fixed2ee-http.log`、型検査は `stage-b2-baseline-typecheck.log`。fixture終了時にこのD1も破棄した。

親から、Session一時通信障害を未認証扱いする共通clientの修正と、編集値/dirty通知・次artifact引継ぎの契約追加を472が対応中と受領した。2eeの中間結果を次の固定版の成功へ読み替えない。共有GUI枠は解放済み、専用IABも停止中。通し録画scenarioを `/private/tmp/minori-image-recording-method/hirano478/scenario-youroku.mjs` へ用意し、Nodeの構文検査のみ成功。まだ録画実行・製品動作成功ではない。

独立workerの成果を主担当が全文確認し、`tests/helpers/hirano478-content-http-probe.mjs` へ統合した。制作入力のae2/2eeと、実行時checkoutのhead/dirtyを別の項目に記録し、HTTPからサーバーSHAを観測できたとは扱わない。主担当がruntime `rollout-2026-10-17T19-44-15-01a14976-56cd-7f10-96b9-7ad9b08d8dcd.jsonl` のsource親IDとturn_contextを照合し、制作担当のmodel `gpt-6.1-sol`、effort `xhigh` を確認した。受入の実行・最終レビューは主担当に残る。これまでの構文検査を、20版上限や認可の実動作成功とは報告しない。

統合後のHTTP補助はNode24の `node --check` と `pnpm lint` が成功。lint原本は `tmp/hirano478/stage-b2-content-probe-lint.log`。実行は新しい固定共通契約を統合後に行う。

### 固定2eeに対する追加HTTP検証（2026-10-17 19:55 JST）

cleanな `c5848d77df0e80da163282381d57761db1d61f45` で通常ローカルfixtureを起動し、固有content HTTP補助は137応答の検査を完了、exitCode=0・`outcome: passed`。非先頭園のRun `49d303ed-01fc-4b9a-82b7-9557bfcb1727`、Draft `b37f191b-b0f7-449a-8041-f5829eb7a64f`、最終revision26、21回の明示保存後にVersion21〜2の20件を保持した。自動保存、復元、共有では版数が増えないこと、3欄の空欄・改行・空白、snapshot `6e5a97c8-754d-4f76-85d1-7f368f2bf46d` の固定と解除、revision不一致3操作の409、別選択園・非所属・未ログイン・同園別本人のcontent8操作の拒否を確認した。同園別本人の別Run `776d729e-2533-472b-8037-01f9824adc45` は403。最後のRun GETの原文とreferenceは生成時と完全一致した。

この補助はHTTPのみで、DB直接照合・Provider呼出数・UI成功の証拠ではない。fixtureは明示SIGTERM後に終了コード143、port5478のlistenerは消えた。正常なdisposeやDB出力取得を主張しない。原本は `tmp/hirano478/stage-b2-content-http-result.json`、`stage-b2-content-http-manifest.json`、`stage-b2-content-http-fixture.log`。manifestにhead/dirty、fixture・API build・補助のSHA256を記録した。次の共通固定版の最終合格へ読み替えない。

競合409・園変更後に保留していた実HTTP応答を返す旧200・Session cookie削除・同園別本人403の実画面scenarioも `/private/tmp/minori-image-recording-method/hirano478/scenario-youroku-boundaries.mjs` へ準備した。Node構文検査だけ成功し、まだブラウザ実行・録画は行っていない。通常画面で録画するfixtureは現在DB出力がcommon-uiモード限定であり、録画と同一D1の直接照合は未取得のまま残る。GUI枠は解放を維持している。

## 固定f50での保存共有UI接続

親からPR120、branch `codex/HIRANO-472-text-persistence`、base main f1cd、固定head `f50aaf8fd5466d91229ec7865f2702e952b06fe8` と限定checkpointを受領し、通常merge `2825ef6914aca80b34cc7a7712d160201fe65789` で統合した。両親は `b1ffac7587d2e6a2c4728e0b5716f5d8eeb9913f` とf50。差分15ファイル353追加77削除に競合はなく、共有ownerの差分をそのまま保持した。上流の最終全体verify/CI/録画は継続中であり、Shipping PASSやmain着地とは扱わない。

公開target/initialDraft/onChange/copyFields契約と実型を照合した。生成前だけ固有の3欄を編集でき、生成後はPersistentTextEditorが唯一の編集元となる。現在値の読取snapshotは保存元へ戻さず、再生成の明示引継ぎと移動確認にだけ利用する。dirty:falseでも引継ぐ判断を維持し、再生成中に追加編集した値も次artifactの新規Draftへseedする。引継ぎを解除した次の生成では新AI原文を使い、既存Draftを上書きしない。旧来の即時AI原文置換操作は、この明示的な次生成の選択へ統合した。別園/本人はform key、別Runの戻る操作はPOPとtarget activationで旧seedを破棄する。

基準版の型検査は成功したが、固有接続後の最終検査は別途実施する。通常routeの録画fixtureは新しい `--dump-evidence --control-stdin` を用い、同sessionへ改行付きstopを送り、6表の出力・disposed・exit0を照合する。旧143終了や別DBの記録をこの証拠へ転用しない。

固有接続の型検査は最初にexactOptionalPropertyTypesの省略props指定で失敗し、undefinedの直接指定を省略spreadへ修正した。修正後の型検査・lintは成功。固有25試験のうち1件はhookからUIモジュールを直接読み込む試験経路でERR_MODULE_NOT_FOUNDとなったため、引継ぎの純粋な値変換を既存modelへ移し、旧source/editの二重状態を削除した。失敗原本 `stage-c-consumer-typecheck.log` と `stage-c-youroku-tests.log` を保持。これらの後続修正を含む最終全体検査はこの固定consumer版で実行する。

## Stage C 保存共有接続と独立レビュー（2026-10-17 JST）

親が許可した共通PR120の固定 `f50aaf8fd5466d91229ec7865f2702e952b06fe8` を通常merge `2825ef6914aca80b34cc7a7712d160201fe65789` で統合した。共通15ファイルの変更を保持し、担当固有の保存共有接続を `3769dfe078fa2713e825ec628a916df6e8ce9faf` へ固定した。Draft PRは [#123](https://github.com/dooochi8/minori_v2/pull/123)、baseはmain、開始基準は引き続き `f1cd4a7e20744ae11987ff207c2eeee55da2e3b9`。上流はmain取込済みとして扱わない。

編集の正本を共通 `PersistentTextEditor` に統一し、`target`・`initialDraft`・`onChange` の確定契約を使用した。再生成へ引き継ぐ3欄は、変更中だけでなく自動保存済みの現在値も含む。旧成果物は内部の再生成中だけ保持し、POPや園・本人の切替に持ち越さない。AI原文は別表示で不変。初回生成前だけはメモリ内で手動編集できる。

同じ3769を独立2名が別contextで読み取りレビューした。sourceの親IDと実turn_contextで両者 `gpt-6.1-sol / xhigh` を照合した。Aは `rollout-2026-10-17T20-32-05-01a149a2-23bb-7e33-8f22-a608b4dac9c1.jsonl`、Bは `rollout-2026-10-17T20-32-19-01a149a2-5a72-7d23-bed5-e0bb1954266c.jsonl`。互いの回答は共有していない。内部推論深度やOS強制のread-onlyは観測していない。

固有3件の指摘を採用した。初回生成がempty/refused/failed/受付不明で成果物を得られない場合も、当該画面の手動3欄を表示してコピーで回収できる。4096 codepointを超える手動欄は引継ぎONの生成前に項目別で拒否し、元値を短縮せず修正可能にする。利用者が破棄を承認した遷移では材料、手動欄、確認段階、コピーattempt、次Runへの引継ぎを初期化し、自身の受付成功によるURL更新と区別する。4096/4097 emojiと空欄の単体検査、および通常画面の回帰scenarioを追加した。修正後の実行検査と独立再レビューはこの時点で継続中。

共通部品にも重要指摘が残る。コピーの認可GET後にClipboard APIが拒否されると、`persistent-editor.tsx` の共通 `report()` が文書エラーとして保存・編集を止める。自動保存前の編集は、唯一の回復操作で保存内容を再読込すると失われる経路がある。文書認可エラーとクリップボードの非対応・権限拒否を分け、現在値と自動保存を維持する必要がある。これは静的経路の確認で、実ブラウザ再現はまだ取得していない。472単独所有のため478では共通コードを変更せず、担当Issueと自チャットへ具体的に記録した。

3769の `pnpm verify` はlint・境界・型検査が成功し、基本519件中518成功・1失敗で停止した。固有25件は成功。失敗は `offline-draft-indexeddb.test.mjs:228` のpending openをcloseする検査で、50ms raceの期待エラー型がfalse、実測115.3285ms。Stage Aと同じ失敗だが原因未確定。未加工ログは `tmp/hirano478/stage-c-3769-verify.log`。client buildは成功し、API検査・DB検査・全build・通常routeの連続録画と同一D1突合・最終head CIは未完。旧版の成功は修正版の最終証拠へ読み替えない。

Issueを再取得してDoneになっていたことを確認したが、原因は未確認。受入未達のためIn Progressへ戻し、同じIssueのTeam・Project・状態・最新checkpointコメント一致を読戻し確認した。実Provider品質、費用承認、本番runnable化、実機は残条件。productionのrunnable:falseを維持している。


## 共有A/B/C追従（2026-10-17 23時台 JST）

共有固定版5b7dd69f64b0f734231998a70fd46c68173aedfaを通常mergeしたheadは7cf3409f600a82242205ddbd9481b18cce50965d。両親はf3c49507392e46d2c9b0a9bee3ed23a55f867a80と5b固定版。379→5bの全10共有blob一致と要録固有コード保持をtmp/hirano478/5b-integration-checkpoint.jsonへ記録し、HIRANO-478へコメント・再取得した。

要録consumerでは同期refのtarget/ready/operationを再生成handlerとprepareで確認する。操作中の旧Runへの履歴移動は確認dialogの確定も閉じる。致命的unavailableでは本文操作を再開せず、画面の移動は可能とする。受付中は既存editorの新操作も閉じる。

onAcceptedの認可済みreceiptだけで引継ぎ先を束縛し、ready.targetの参照とresult.reference/editor artifactIdが一致した時だけinitialDraftを渡す。初回の手動3欄と再生成前editorの現在値は、観察失敗からGET再確認する直前の編集も保持する。既存Draftの保存値を優先する。POP/別activationでは古いreceiptを復活させない。

observation_failedでは明示GET再確認だけを公開する。正規quota拒否はsubmissionを表示し、初回manualまたは既存Run/Draftを保持する。explicitだけ明示再送可能であり、storage_blocked/unknown/auth/invalidから新受付を開かない。POST前storage_unavailableは未送信の案内を表示する。

f3の実quota初回/再生成と復元保留中競合は赤として原本保持する。この版での型・関連試験・通常画面GET喪失回復・復元保留/履歴・実quota/同D1・全体verify/独立2レビュー/CI/連続動画は取得中であり、未取得を成功扱いしない。実Provider・費用・公開・本番runnable・実機は未実行。


独立2レビューの83388版で、GET再確認が保持中editorの復元を追い越す、受付時と再確認時の引継ぎ選択がずれて4097 codepoint seedを通す、失敗Runからの再生成がquota/端末保存拒否された時に前のsourceを破棄する、の3経路を指摘として取得した。再確認も同期idle/disabledでガードし、受付済みの引継ぎ判断で上限検査する。観察失敗中の引継ぎチェックは変更せず、未受付の試行は準備前のinheritanceへ戻して既存editorを保持する。これらの修正について新しい固定版で再検査する。
