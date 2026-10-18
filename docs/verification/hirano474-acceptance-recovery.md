# HIRANO-474 製作レシピの受付不明復旧

2026-10-18 JST。状態は先行準備であり、復旧実装・受入完了ではない。

## 対象と依存

- 固定main/HEAD: `17e8a17a021d08a527d5086ec4854253194e68f7`
- 専用branch: `codex/HIRANO-474-seisaku-acceptance-recovery`
- 専用WT: `/Users/norihitohirano/.codex/worktrees/hirano-474-seisaku-flow/minori_v2`
- 関連要件: CORE6-SEISAKU、HIRANO-474。共有ownerはHIRANO-472。
- 親はbriefの`apps/client/src`を誤記と訂正し、`apps/client/app/seisaku-compose/{components.tsx,generation-model.ts,navigation-guard.tsx}`、固有generation/UIテスト、新しい固有helper、この文書の7pathを確認した。必要なものだけ変更する。
- 共有hooks/client/editor/API/schema/migration/fixture/router/index/root依存は読取のみ。

PR124旧head `73e7b734bc14f5e687b077253b54dbeb0919301a`は、親から受付確認後の編集引継ぎと再生成確認後quota拒否の問題が報告されており、検証済み契約として使わない。修正版の具体的な固定checkpointと通常merge許可の中継を待つ。上流が未mergeであること自体はconsumer取込禁止の理由ではなく、親は検証済み固定版を専用branchへ取り込む指示を出せる。mainへの新PR mergeは別の本人許可が必要。

## 現在の失敗と実測

通常`/ai/seisaku`で、初回生成と再生成の実202をサーバーからbodyまで取得した後、ブラウザへの配送だけをabortした。両方で受付不明となり、明示確認・解除操作がない。reload後も同pending key、追加のRun POSTは0。サーバーのRunは完了しているため、単純な再生成で解決してはいけない。

現consumerは`begin → onAccepted → finally settled`を使う。POST結果不明では受付通知がなく、`settled`が今回の9値snapshotをidle/previousへ戻す。202受領後のGET失敗は別経路で、認可済みreceipt/targetを保持したGET-only再観察が既存契約にある。reconciliation_pendingの結果不明もPOST受付不明と区別する。

安価なredには固有の通常ブラウザhelperを使う。新しい未実装eventを現reducerへ渡して不正acceptedを作る試験や、unknownと既知拒否を区別しない`begin → settled`だけの試験は追加しない。結果分類の確定後に固有unit試験を足す。

## 固有helperの実行

Node24、既存の固定main build、専用の空portを使う。製品sourceが変わった場合は先にtypecheck/buildを行う。共有fixtureは編集しない。

```sh
node apps/api/tests/helpers/hirano472-text-preview.mjs --port=8484 --dump-evidence --control-stdin > tmp/hirano474-acceptance-recovery/scoped-preparation/fixture.log 2>&1
```

stdinを保持して通常画面fixtureを起動する。`--common-ui`を付けない。起動logのHEAD/dirtyと、helper側のHEAD/dirtyを照合する。同じfixtureを他検査と共有しない。

別端末で以下を実行する。outputは絶対pathを指定する。

```sh
node tests/helpers/hirano474-seisaku-acceptance-recovery.mjs capture http://127.0.0.1:8484 /absolute/output
node tests/helpers/hirano474-seisaku-acceptance-recovery.mjs require-confirm http://127.0.0.1:8484 /absolute/output --confirm-name=受付状況を確認
```

`capture`と`require-confirm`はそれぞれ新しいfixtureで実行する。前者は現状診断、後者は通常画面に指定したaccessible nameの明示確認buttonを要求する。`require-confirm`は現mainで`required explicit acceptance confirmation is missing / false !== true`となりexit1。両caseを撮影・保存してから判定する。操作の存在だけでは復旧成功としない。現時点では確認/解除をクリックする復旧シナリオは実装していない。

HTTPは127.0.0.1の専有originに限定し、他originを拒否する。Run POSTのkey/body SHA/実receipt、親Run、画面のbutton一覧、pending key、reload後追加POST数、9手動値、PNG、動画を保存する。レスポンスを偽造せず、実HTTPの配送だけ故障注入する。合成入力以外を使わない。

終了時にfixtureのstdinへ`stop`と改行を送り、10表dump・disposed true・exit0を採取してから照合する。

```sh
node tests/helpers/hirano474-seisaku-acceptance-recovery.mjs verify-d1 tmp/hirano474-acceptance-recovery/scoped-preparation/fixture.log /absolute/output
```

同fixtureの全Run、key、園、機能、親Run、succeeded、各合成credit1、Provider回数、追加POST0を照合する。最小fixtureの総Run3は、初回喪失1 + 再生成の準備Run1 + 再生成喪失1。実Provider品質・実費の合格には使わない。

## 固有状態の設計

Sol/highの独立2案と、両案完了後のSol/high cross-judgeを実施した。同一モデルの独立比較で、モデル多様性ではない。3担当とも実turn_contextのmodel/effort一致を確認し、read-only実行ログは監査済み。実装後の独立2レビューは別途必要。

Aの単一unionに`pending + previous + activity`を加える案を暫定baseにする。Bの独立2枠案もreducerへ整合を集約できるため、「呼出側で調停が必要」との理由では棄却しない。Aを選ぶ理由は、現行状態からの移行が小さく、同時に成立しない状態をunionで閉じやすい点にある。両案ともrubricは9/10で、実動作点ではない。親editorと共有Runの復帰が未確定なため、最終設計の合格にはしない。

呼出側の原則は次のとおり。下記は固有modelの設計で、共有hookへ新APIを要求するものではない。

1. 送信開始時に9値をコピーし、現在attemptへ一度だけ束縛する。beginが受理されなければ共有送信へ進めない。
2. Promise終了とattempt終了を分ける。結果がunknownなら今回の9値・sourceを保持する。nullと全項目空文字を区別する。
3. 明示確認は同じattemptを継続する。生成input/body/keyは共有ownerに任せ、consumerは複製しない。
4. 認可済みreceiptを受けた時だけacceptedへ進め、既存target/activation/artifact一致後にseedする。GET失敗中は保持する。
5. 既知拒否・明示解除成功では今回pendingだけを終了する。取消・解除失敗では保持する。reset/園本人切替/認可閉鎖後の遅延応答は無視する。

型の候補は`idle | accepted | pending`、pendingはattempt/source/value/previousと`sending | unknown | confirming | discarding`を持つ。関数の具体的なイベント名・戻り値は共有修正版の結果分類と通知順序を照合してから決める。本接続は未着手。

採用しない点と未知:

- `previous`は親Runや親editorの保存状態ではない。現行はeditorがready/保存済みになるとhandoffを解放するため、再生成開始時のpreviousがnullでも親Runは存在する。consumer独自のRunキャッシュやURL復帰で共有側の429後不整合を隠さない。
- Bの「旧editorをhiddenでmounted保持」はそのまま採用しない。PersistentTextEditorはdirty/非busyなら500msでautosaveし、hidden/fieldset無効では停止しない。未保存9値の保護と保存継続の扱いを分け、共有契約と実動作で確かめる。
- attemptに加えるoperation識別は、同じattemptの旧操作完了が次操作後へ届く契約で必要な場合に限定する。現generateはawait後の結果処理とfinally間にawaitがなく、初回finallyが次確認を解除する競合は未観測。opaqueな内部ticketで足りるなら、独立したフォーム世代機構や多数のtokenを呼出側へ公開しない。
- 共有の確認receipt通知順序、既知拒否/解除後の親Run復帰と次retry、storage解除失敗、公開停止中の復旧可否は未確定。旧73e7では実装しない。

独立候補/採点/原本は専有出力`scoped-preparation/design/`に保存。候補の未実装event試験と、unknownを分類しないbegin→settled試験は棄却し、実通常ブラウザのPOST応答喪失redを採用した。9値寿命の合格は後続の実unknown結果を通すcaller試験と、受付確認後の同Run/9値一致で判定する。

## 後続の受入試験

| Test ID | 操作 | 必須の結果 |
|---|---|---|
| H474-REC01 | 初回POST応答喪失→明示確認 | 同key/bodyの確認POST、同Run、Provider1/credit1、新keyでの追加生成POST0、9手動値維持 |
| H474-REC02 | 編集後再生成のPOST応答喪失→確認 | 同parent/key/body/Run、空欄/空白/改行維持、原AI不変 |
| H474-REC03 | 再確認unknown/既知拒否/storage解除失敗 | 自動新key化なし、値保持、連打遮断、既知拒否後の親Runと次retry維持 |
| H474-REC04 | reloadで本文欠落→明示解除 | 確認なし、重複警告、取消/失敗/成功を区別、解除自体はRun POST0 |
| H474-REC05 | 実202受領後GETだけ失敗→再観察 | GET-only、同Run/target、追加POST0、seed維持 |
| H474-REC06 | 処理中連打/強制submit/園本人機能切替/履歴 | 旧attempt/旧scope応答で本文や操作を復活させない |
| H474-REC07 | Session401後の遅延202/旧実200 | 認可閉鎖、旧受付形式遮断 |
| H474-REC08 | 409/保存不明/GET回復→型保持保存reload | 9値/revision一致、原AI不変、保存用の再POSTなし |
| H474-REC09 | 明示保存20版/restore/固定共有 | autosave/restore/shareは版を消費せず、snapshotは固定 |

共有修正版受領後、固有unit/UI試験と通常HTTP/D1/ブラウザを実行する。新連続動画に入力→確認→Mock生成→今回の復旧操作→編集→明示保存→reload→復元→コピー/共有を含め、本文欠落後の重複警告付き明示解除も記録する。同版のRun/Draft/revision/Version/Snapshot/値hashを照合する。旧動画と今回のunknown診断動画で新復旧の合格を代替しない。

## 検証と未達

独立出力: `tmp/hirano474-acceptance-recovery/scoped-preparation/`。今回の動画は診断用で、全編再生・新復旧の受入は未実施。上記REC01〜09、実装後の独立2レビュー、最終head CIは未実施。pnpm verifyはexit0。基本563/API364/DB15、計942件がpass、fail/cancel/skipはすべて0。lint・境界検査・型検査・Web/Worker dry-run buildも成功した。実行対象のhelper SHA-256は`0d530a37e01982a80300f853991b472007a8dee083ede71f3549ac815a6a989e`。この文書への検査結果追記だけは終了後に行った。require-confirmは期待redのexit1であり、verify成功を復旧機能合格へ読み替えない。

実Provider・実AI品質/費用評価・本番公開/runnable化・iOS実機の元条件は未達。production runnable:falseを維持。Issue In Progress、Doneにしない。
