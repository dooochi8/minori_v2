# HIRANO-474 製作レシピの受付不明復旧

2026-10-19 JST（着手は10月18日）。consumer実装と通常画面の復旧受入を実施。無関係query変更を挟む条件付き共有依存が1件残るため、復旧全体の完了とはしない。

## 対象と依存

- 関連要件: CORE6-SEISAKU、HIRANO-474。共有text flowのownerはHIRANO-472。
- 基点main: `17e8a17a021d08a527d5086ec4854253194e68f7`。
- 共有固定版: PR125 `bc5fd97745de4dfa7afae22b5a9227b2c8eb5502`。親の明示許可により通常mergeした。main着地は前提にしない。
- 旧PR124 `73e7b734bc14f5e687b077253b54dbeb0919301a`は保全し、直接取り込んでいない。
- 専用branch: `codex/HIRANO-474-seisaku-acceptance-recovery`。専用WT: `/Users/norihitohirano/.codex/worktrees/hirano-474-seisaku-flow/minori_v2`。
- 変更は `apps/client/app/seisaku-compose/{components.tsx,generation-model.ts,navigation-guard.tsx}`、固有generation/UIテスト、固有recovery helper、この文書の7pathだけ。親が訂正した`app/`を正本とする。
- 共有hooks/client/editor/API/schema/migration/fixture/router/root依存、他consumerは変更しない。新PRはPR125のbranchをbaseとし、未main依存と旧PR124の保全を記載する。既存PRのretarget、main mergeは行わない。

## 故障と修正

修正前mainでは、初回・再生成の実202をサーバーからbodyまで取得して配送だけをabortすると、明示確認・解除がない受付不明へ残った。固有helperの`require-confirm`は `required explicit acceptance confirmation is missing / false !== true`、exit1。原本は`tmp/hirano474-acceptance-recovery/scoped-preparation/`に保全した。

consumerのhandoffを `idle | accepted | pending`、pendingのactivityを `sending | unknown | confirming | blocked` とした。送信時のattempt/source/9値/previousをunknownでも保持し、Promise終了で破棄しない。beginが受理された場合だけ共有sendへ進む。

「受付状況を確認」は引数なしの共有`confirmUnknown()`を呼び、元のonAcceptedで同attemptへ戻す。同期lockとpending activityで連打を閉じる。receiptのclient/parent/attemptと、本人・園・Run・pathnameの現在選択を照合し、共有target/activation/artifactが一致した時だけseedする。202後のGET失敗は同じRunのGET-only再観察を使う。

unknownでも元のPersistentTextEditorを表示・mountedのまま保ち、操作を無効化する。**既存autosaveは元Draftへ継続する**。非表示やfieldset無効化でautosaveが止まるとは扱わない。正規429はpendingを終了して親Run/editorへ戻し、次の明示retryだけが新keyになる。storage cleanup失敗では共有busyを迂回しない。

reloadで本文を失った場合は確認を出さず、「受付不明を解除」から重複の可能性を警告するdialogを出す。取消とcleanup失敗はキーを保ち、成功した明示解除だけがキーを消す。解除はサーバー上の生成取消ではなく、解除自体も次の生成も自動POSTしない。園切替もeditor操作中は同期lockで閉じる。

## 受入結果

通常`/ai/seisaku`、非先頭の所属園、合成入力、実HTTP/D1、Mock Providerで検査した。外部originへの通信は拒否し、故障注入は実レスポンス取得後の配送abortまたはローカルStorage失敗に限定した。quotaのサーバー未到達abortは、確認時の実429を得るため別途記録した。

| Test ID | 実行した経路 | 結果・証拠 |
|---|---|---|
| H474-REC01 | 初回応答喪失1/2回→明示確認 | 同key/body/Run、連打追加POSTなし、9値保持 |
| H474-REC02 | 編集後再生成の応答喪失1/2回→確認 | 同parent/key/body/Run、空欄/空白/改行保持、原AI不変 |
| H474-REC03 | 確認後unknown、実quota429、解除Storage失敗 | 自動新key化なし。429後に元Run/Draft/9値を保持し、次の明示retryだけ新keyで実429 |
| H474-REC04 | 初回/再生成でreload→本文欠落→明示解除 | 確認なし、重複警告、取消/失敗でキー維持、解除の追加Run POST0 |
| H474-REC05 | 確認202後の実GET200配送喪失→再観察 | 同RunのGET-only、追加POST0、seedとreload一致 |
| H474-REC06 | 全6editor操作中の強制submit/履歴移動、旧実200の園・本人切替 | 操作中の生成/離脱を遮断。全ページ園移動後の旧応答を本文・clipboardへ適用しない |
| H474-REC07 | Session401後の遅延実200、別本人・未所属園 | 旧editor/clipboardへ適用しない。確認の実202を保留し、全ページの園/機能切替・Session401後に配送しても旧本文/Runを適用しないことを追加実測 |
| H474-REC08 | revision409、GET回復、保存reload、clipboard拒否 | 9値/revision維持、原AI不変。各検査で取得・実行した経路だけを合格扱い |
| H474-REC09 | 明示保存21回、restore、固定共有 | 最新20版は21..2。autosave/restore/copy/shareは版を消費せず、共有後Draft変更でもsnapshot固定 |

主要復旧6ケースはHEAD `48f285bd0a208299af22193520d8643bc58cdbec`、cleanでexit0。同D1のRun9/合成Provider9回/9credit、held user/provider0、全run/key/parent/原AI、Draft text/revision、20版、snapshot textを照合した。

helperを強化したHEAD `45e16d46731ca568a9d1d57742362137f0033bb9`でも実quota検査はexit0。同D1はRun1/Provider1回/1credit、held0、元Draft text/revision一致、dispose/exit0。

同HEADの追加境界12ケースと実HTTP検査はexit0。境界fixtureの同D1はRun16/Provider16回/16credit、held0、全Run succeeded/seisaku、原AI不変。HTTP検査は9値の空白保持、revision25、20版、snapshot固定、409、別園404、別本人Draft404/Run403、Sessionなし401、園headerなし400、未所属園共有404を確認した。旧helperの園SPA切替は新しい操作lockと前提が異なるため、ignoredコピーで全ページ移動へ置換し、コピーのSHAを記録した。

375px幅では受付確認をEnterで実行し、解除dialogのEscape取消、フォーカス復帰、横はみ出しなしを実測した。2ケースexit0。最初の狭幅fixtureはstdin閉鎖によりdispose/D1未確認として保全し、別fixtureで2ケースを取り直した。遅延確認202の3ケースと合わせて同D1のRun5/Provider5回/5credit、held0、Draft text/revision一致、dispose/exit0を確認した。この再検査は文書だけdirtyで、製品sourceはHEAD45eと一致する。

主要動画6本とquota動画1本は、全フレームdecodeとChromiumで終端まで8倍速再生を完了し、error null/ended trueを記録した。入力→確認→Mock生成→復旧→編集→明示版保存→reload→復元→コピー/園内共有を同じ連続動画に含む。復旧後画面、狭幅の解除dialog、条件付きURL問題のdialogを静止画で目視確認した。全編を等速で目視したとは主張しない。

## 独立レビューと残る共有依存

固定HEAD45e、共通入力SHA-256 `979110e0dad07697a11af11b637c660d2917e357dec294927e1d8777dea324bc`を、独立したSol/highの読み取り専用explorer 2本でレビューした。Aはcritical0/warning1/nit0、Bは0/0/0。相互回答を共有せず、両方の完了後に統合した。同モデルのためprovider多様性はない。

両レビューはdiffと共有呼出経路を読み、deslop/no-comments/認可境界も同じ入力へ統合した。追加の専門agentを省いた理由は、同じ差分・同じ責任と判定軸を独立2レビューで維持できるため。実turn_contextは2本と実装workerすべてgpt-6.1-sol/highに一致。実行ログでレビュー中の書込/build/test/browserなしを監査した。OS強制read-onlyと内部推論深度は観測・保証していない。

Aのwarningは**採用・未解決**。受付不明中、同じ本人/園/RunでRouter経由の`display=large`追加を挟み、明示確認すると実202を受けても結果への遷移が離脱dialogで止まる。「編集を続ける」で元URLに残り、確認buttonが消える。共有`text-generation/hooks.ts`の`confirmUnknown`が古い`deliver/setParams`を保持し、追加queryを落とした遷移がconsumerの予定遷移判定と衝突する。通常画面にquery追加操作は未確認だが、Router経路で実証したため棄却しない。共有ownerによる正本修正と固定版の再受入が必要。consumer独自のURL復帰やRun cacheでは隠さない。

再現診断の`ok:true`は**バグを再現できた**という意味で、復旧機能合格ではない。指摘はHIRANO-474へ記録し本文一致を読戻した。共有領域の修正、親・兄弟chatへの直接送信はしていない。

## 実行方法と証拠

Node24、専用の空port、通常画面fixtureを使う。fixtureはstdinを保持する端末で起動し、`--common-ui`を付けない。

```sh
node apps/api/tests/helpers/hirano472-text-preview.mjs --port=8484 --dump-evidence --control-stdin
node tests/helpers/hirano474-seisaku-acceptance-recovery.mjs recover http://127.0.0.1:8484 /absolute/recovery-output
```

quotaは新fixtureに`--quota-limit=1`を付け、別outputで`quota`を実行する。fixtureのstdinへ`stop`と改行を送り、D1 dump・disposed true・exit0を得てから照合する。

```sh
node tests/helpers/hirano474-seisaku-acceptance-recovery.mjs verify-recovery-d1 /absolute/fixture.log /absolute/recovery-output
```

旧`capture`/`require-confirm`/`verify-d1`は準備時red診断として保持した。実装後の復旧判定には`recover`/`quota`と対応D1を使う。最終証拠の根は`tmp/hirano474-acceptance-recovery/recovery/`。

- `browser/recovery-result.json`、`recovery-d1.json`、`playback-result.json`: 主要6ケース。
- `quota-final-browser/`: 実429と次の明示retry、D1、動画再生。
- `boundary-result.json`、`boundary-d1.json`、`content-http/result.json`: 追加境界と同D1。
- `narrow-browser/`は初回、`narrow-verified-browser/`は正常終了を確認した狭幅・キーボード再検査。`late-browser/`は遅延確認202、`scope-d1.json`は5ケース同D1。
- `query-browser-corrected/`、`query-probe-final-source.json`: 条件付き共有依存の実再現。
- `agent-runtime-audit.json`、`seisaku_recovery_review_*-final.md`、`*-tool-calls.json`: 独立レビュー原本と実行監査。

初回のport衝突、fixture準備前の接続失敗、診断URLの誤結合、D1 snapshot列名の誤認、異なるquota単位の合算による検査失敗は原本を残し、訂正後の別結果と区別した。依存の自動installはAlready up to dateで終了し、lockfileは不変。未実行・失敗を成功へ読み替えない。

## 全体検査と未達

固有unit/UIは18件pass、指定lint/typecheck/buildはexit0。現consumer版のfull `pnpm verify`はexit0。基本568/API364/DB16、計948件pass、fail/cancel/skip0。lint・境界・型・Web/Worker dry-run buildも成功した。最初の集計で旧DB15を使った947件は誤りとして訂正済み。最終head CIとPR読戻しは後続の外部記録へ残す。準備版mainの942件passは現実装の全体検査と混同しない。

共有warning、実Provider・実AI品質/費用評価・本番公開/runnable化・iOS実機は未達。production `runnable:false`を維持し、Linearは人の確認が必要なIn Reviewへ移す。mainへmergeせず、Doneにしない。
