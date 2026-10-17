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

## 確認できた現行経路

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
- [ ] `architect`の設計比較を確定する。上流契約未受領のため、接続形状の決定は保留する。
- [x] 最初のゲートはIssue再取得、専用worktree、入力SHA、所有境界、モデル記録の照合とする。
- [x] 独立作業は固有要件・試験・録画手順の準備とする。接続コードは上流契約受領後に進める。
- [x] 共通の可変状態は472だけが所有する。担当固有の変更は本worktreeへ隔離する。
- [x] 最小分担は固有consumerの一担当と読取調査。既存の四担当へ分かれているため、固有実装を再委譲しない。
- [ ] 親が許可した上流版を通常mergeし、固有consumerだけを接続する。rebaseは今回の明示禁止に従い行わない。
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
