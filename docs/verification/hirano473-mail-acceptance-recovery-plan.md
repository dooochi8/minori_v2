# HIRANO-473 メール受付不明復旧の先行準備

2026-10-18 JST。対象は通常画面 `/ai/mail`。これは契約受領前の準備記録であり、復旧実装の完了・新しい受入条件の合格記録ではない。

## 固定入力と工程

- 基準main: `17e8a17a021d08a527d5086ec4854253194e68f7`。
- 専用branch: `codex/HIRANO-473-mail-acceptance-recovery`。
- 上流参考: PR124 head `73e7b734bc14f5e687b077253b54dbeb0919301a`。未merge、親による検証済み契約の通知と通常merge許可は未受領。
- PR124の正規差分はmerge-base `302f74d24a51f36b37c7d4ff22dbbb012b6a3283` から確認する。現在mainからheadへの二点差分はPR差分ではない。
- poteto-modeの調査・再開工程とhow、tddの失敗再現準備、verifyを適用。スキル上のhow explainerは同一Sol/highで読取のみ。実装・独立2レビュー・全verify・CI・通常画面動画・D1照合は契約受領後の工程として残す。

## 専有候補と今回の書込

以下10件がmail担当の候補。今回は最後の補助テストと本計画の2件だけを作成する。他の8件は読取のみで、後段でも必要なものだけを変更する。

| パス | 用途 |
| --- | --- |
| `apps/client/app/mail-compose/components.tsx` | 復旧操作の受渡し、生成開始時の引継ぎ選択とattemptの寿命 |
| `apps/client/app/mail-compose/generation-result.tsx` | 明示受付確認と解除の表示、処理中表示 |
| `apps/client/app/mail-compose/generation-model.ts` | 二種類のunknownを分ける必要がある場合だけ |
| `apps/client/app/mail-compose/editor-handoff.ts` | 同じreceipt/targetへ引継ぐ識別情報を変える場合だけ |
| `apps/client/app/mail-compose/navigation-guard.tsx` | 確認処理中の遷移ガード変更が必要な場合だけ |
| `tests/mail-compose-ui.test.mjs` | mail固有表示の回帰 |
| `tests/mail-editor-handoff.test.mjs` | 手動編集・receipt/targetの一致と旧結果拒否 |
| `tests/mail-generation.test.mjs` | 受付不明と受付済みRunの結果不明の区別 |
| `tests/helpers/hirano473-mail-acceptance-recovery.mjs` | 現行表示のソース実行・SSR再現。後段E2Eの代替にはしない |
| `docs/verification/hirano473-mail-acceptance-recovery-plan.md` | 本計画・受入対応表 |

依頼記載の `apps/client/src` は実在せず、実装は `apps/client/app` 配下。親が上記10パスと実体appの書込範囲・共有/他機能との重複0を確認した。パスの追加判断待ちは解消済み。mailの出力型subject/body、route、CSS、packagesのPrompt/schemaは現時点で変更不要。変更候補を増やす必要が生じたら先に具体パスを記録する。

`text-generation/hooks.ts`、`text-generation/client.ts`、`shared-form/persistent-editor.tsx`、共有schema/migration/fixtureは472所有で読取のみ。PR124の正規差分は共有8ファイルでmail固有との直接重複はないが、hook状態型・receipt・callback・復旧関数が接続境界になる。他機能のpath、共有設定、共有checkoutは編集しない。

## 親からの追加観測と状態

親はPR124参考版73e7の検証で、受付確認後の手動編集引継ぎ、および再生成の受付確認後に実quota429となると親Run表示が失われ次retryがrun_selectedになる問題を観測した。これは親からの中継情報であり、473自身の新しい実行証拠ではない。73e7を後続consumer接続の合格checkpointにしない。

上流がmain未着地でも、親が検証済み固定版と通常mergeを具体的に許可すれば専用branchへ取り込める。上流のmain着地を必須ゲートにはしない。現在はその固定修正版・契約・通常merge許可が未受領なので本接続しない。

## 現mainで確認した不足

1. `generation-result.tsx` の受付不明は説明だけで、受付確認も解除もない。通常consumerが渡す操作は `retryObservation` だけ。
2. `components.tsx` はunknown/error等への遷移とsubmit結果がaccepted以外の場合に `generationAttempt` を破棄する。ボタン追加だけでは編集引継ぎを復旧できない。
3. 引継ぎ値は `onAccepted` で最新manual/editorのrefから取得し、`preserve` 選択を適用する。確認時にcallbackを作り直すと送信時のmanual/editorの出所を失い得る。独自保存storeや本文の永続保存を追加せず、上流契約に合わせてattemptとcallbackの保持方法を決める。
4. `generation-model.ts` はhookの受付不明と、既存Runのoutcome null・reconciliation_pendingを同じobservationへ畳む。observationだけを根拠に受付解除を表示しない。受付済みRunに新規受付の確認を出さない。
5. 202受領後の取得失敗は `observation_failed`。既存の同target観察再試行を維持する。このGET-only経路と送信応答喪失後の同一受付確認は別の受入条件。
6. Session失効、本人・園・機能切替、unmountでattempt/コピー/編集操作を失効させる。中断だけに依存せず、遅延した旧200とcallbackを現在の編集対象へ採用しない。

PR124の `confirmUnknown` / `discardUnknown` / `unknownRecovery` は未検証の参考名。本接続・状態型の推測追加・独自の確認APIや保存storeは作らない。

## 契約に依存しないattempt保持の設計

未確定のhook関数引数・callback再送条件・状態型をコードへ追加しない。下記はconsumerが守る不変条件であり、具体APIの決定ではない。

| 局面 | 残すもの | 破棄/禁止するもの |
| --- | --- | --- |
| 生成開始 | 一つのattempt識別子、現在のscope/activation、引継ぐ/新AIを使う選択、手動欄か既存editorかという出所 | 旧attemptを後の操作へ再利用しない |
| 送信応答喪失 | 同じattempt、選択、出所。元のonAcceptedが動ける寿命 | unknownになっただけでattemptを消さない。独自body保存/新key作成なし |
| 同タブの受付確認 | 同attempt・同scopeで共有側が確定したreceiptだけを採用。manualなら同じ手動ref、editorなら同targetの現在値を選択に沿って引継ぐ | 復旧時の表示状態からmanual/editorを選び直さない。別targetの値をseedにしない |
| 完成しeditor初期化 | receipt.target、client、artifact一致時だけseed。元AIと引継ぎ手動値は分ける | 再観察やreloadで既存Draftを初期値で上書きしない |
| 明確な受付拒否/解除 | 元manual/editorの値を残す。再生成なら元Run・元Draftへ復帰し、再試行は明示操作だけ | quota拒否で親Runを消さない。consumer側で共有Run状態を偽装しない |
| 本人/園/機能切替、401、unmount | 現scopeの失効を先に確定 | attempt/callback/コピーを破棄。遅延受付や旧実200を現editorへ採用しない |

値をいつ固定するかは既存の「onAcceptedで最新refを読む」と、受付不明中に編集を許すかという共有契約に照合して確定する。送信開始時の選択と出所は固定し、古い本文の安易なsnapshot追加はしない。再生成quota後の親Run復帰は共通hookの責任であり、473から独自stateや迂回submitで修復しない。

追加ケースAR13：完成済み親Run・手動編集・Draft revisionを記録→再生成受付応答を喪失→明示確認が実quota429→親Runと編集が同じID/値で復元→次の明示再生成がrun_selectedにならず、同じ親への操作として扱われる。拒否分のRun/Provider/credit増加0を同D1で確認する。実行は検証済み修正版受領後。

## 要件とTest ID

- REQ-API-01 / REQ-COST-03、T-IDEM-01 / T-COST-02: AR01〜06で同一受付・Run・Provider・creditとGET-onlyを照合する。
- REQ-ORG-02 / REQ-CONTENT-01、T-TENANT-01 / T-HISTORY-01: AR07〜08で本人・園・Sessionと旧応答の失効を照合する。
- REQ-CONTENT-02、T-DRAFT-01: AR01〜02・09〜11で手動編集引継ぎ・型保持・原AI不変・409・20版を照合する。
- REQ-CONTENT-03、T-SHARE-01: AR12で固定snapshotと非公開材料の除外を照合する。
- REQ-APP-04、T-SAFE-01: メール送信経路を増やさない。mail固有T-FEAT-01は件名・本文の別編集/コピーと既存fixtureを維持する。

## 今回の実行再現

補助テストは固定HEADの製品ソースと作業ツリーの同一性を確認してから、既存TypeScript・React・ReactDOMでコンポーネントを実行する。ビルド済みdistを使わず、対象ソースのSHA-256とランタイム版、HTML、操作数を残す。

```sh
node tests/helpers/hirano473-mail-acceptance-recovery.mjs --head 17e8a17a021d08a527d5086ec4854253194e68f7 --output tmp/hirano473-evidence/acceptance-recovery-prep/ssr
node tests/helpers/hirano473-mail-acceptance-recovery.mjs --head 17e8a17a021d08a527d5086ec4854253194e68f7 --output tmp/hirano473-evidence/acceptance-recovery-prep/red --require-recovery-action
```

今回の実行結果は第1コマンドexit 0、unknownの操作数0、受付後取得失敗の操作数1（「実行結果を再確認」）、明示クリック時のcallback1回。第2はexit 1で「明示的に受付を確認する操作がない」のAssertionErrorとなった。補助テストのlintはexit 0。

第1コマンドは現行不足の特徴付け。第2は明示操作がないため失敗する既知RED。失敗を成功へ読み替えず、stderrを全文保持する。SSRとcallback検査だけではHTTPのGET-only・通常ブラウザ・D1・Provider/credit・同key/bodyの成立を証明しない。後段では契約に基づいた通常画面テストへ置き換える。

## 契約受領後の受入対応表

全ケースは合成入力と専用local D1。実Provider、実費、公開、runnable変更、deploy、実業務データ、メール送信は対象外。

| ID | 通常画面での操作・注入 | 必須の観測と合否 |
| --- | --- | --- |
| AR01 | 生成前に手動件名/本文を編集し、引継ぎを明示選択。受付をサーバーへ通して応答だけ失う | 自動再送なし。unknownを表示し、編集値と引継ぎ意図を保持 |
| AR02 | 同タブで明示的に受付を確認 | 同じkey・正規化後body・parentRunId。確認の同内容POSTは許されるが新keyや新規生成POSTなし。同Run、Provider1、credit1。RunのGET開始後も件名/本文を正確に引継ぐ |
| AR03 | 確認を連打、確認中の生成/再生成/解除/保存/遷移を試す | 二重処理なし。解除と確認が競合せず、処理中表示と操作制御が一致 |
| AR04 | unknownからreloadして本文のメモリが失われる | bodyをsessionStorage等から捏造しない。再POST不可。二重生成の可能性を警告した明示解除だけ。解除自体は新規生成をしない |
| AR05 | 202を受領してからGET応答を一時的に失敗させ、実行結果を再確認 | 同RunへのGETだけ。受付/再生成POST増加0。受付解除UIを出さない |
| AR06 | 既存Runがoutcome null・reconciliation_pending | 受付不明の操作を誤表示しない。完成/精算済み扱いにしない |
| AR07 | 確認中に本人・園・機能を切替、旧実HTTP200を遅延解放 | 旧本文・receipt・seed・コピー/保存/共有操作を新scopeへ採用しない |
| AR08 | 確認/取得中にSession401 | Sessionを更新し旧入力/editor/attemptを失効。後続の旧実200を採用しない |
| AR09 | 復旧結果を編集/保存、409や保存応答喪失を注入 | 編集保持。保存成功を捏造せず、不明な保存はGETで照合。再POSTで解決しない |
| AR10 | 件名/本文の空白・改行・Unicodeを含む手動値を保存してreload | JSON型subject/bodyと値の完全一致。元AIは不変。受付POST/Provider/creditは増えない |
| AR11 | 明示保存を21回、過去版を復元、自動保存・共有 | 直近20版。自動保存/共有/復元は不要な版を増やさない。revisionと保存値を実GETで照合 |
| AR12 | 復旧したDraftを共有後に再編集 | snapshotは共有時点で固定。原メール・返信要点・Promptを含めず、権限外GETを拒否 |

合成手動値は次のJSONとする。空白・改行・Unicodeを完全一致で照合する。

```json
{
  "subject": "  【確認済み】園庭開放🌱  ",
  "body": "\n園庭開放の中止を了解しました。\n振替日は未定です。\n"
}
```

材料は既存mail ja-business fixtureと同じ中止・振替未定の入力を使う。新しいprivate fixtureやDB migrationは追加しない。

## 通常画面の応答喪失・HTTP/D1 helper準備

同じ補助テストに `--browser-loss` と `--d1` モードを用意した。これは初回応答喪失の再現・記録までで、未確定の受付確認ボタンを推測して押さない。通常 `/ai/mail` を使い、非先頭園で手動編集→引継ぎ選択→実サーバー202を取得した後だけブラウザ側で応答を失わせる。最初からPOSTを遮断する注入とは区別する。key/body hash・Run GET・手動欄の保持値・連続動画を記録する。

D1モードは既存共有previewの `browserD1Evidence` を読取り、同head・fresh fixture・同Run・Provider1/credit1/保留0・原文一致を照合する。共通fixtureやDBには書かない。採取したJSONLから対象dumpを抽出して渡す。初回応答喪失以降の確認/解除/再生成quota復帰が成功したとは出力しない。

```sh
node tests/helpers/hirano473-mail-acceptance-recovery.mjs --head <固定head> --output <専用出力> --browser-loss --origin <親確認済みloopback-origin> --playwright <既存Playwright-module> --require-recovery-action
node tests/helpers/hirano473-mail-acceptance-recovery.mjs --head <同head> --output <専用出力> --d1 <同fixtureのD1-dump.json> --browser-result <同実行のbrowser-result.json>
```

追加browserモードは準備段階では未実行でwritten_unverified。D1照合器は合成記録による自己試験6例を実行し、正常形1例を受理、別head・Provider2回・credit2・key変更・余分なRunの5例を拒否した。これは検査器の自己試験であり、実D1や復旧成功の証拠ではない。構文/lintとSSRの既存モードも検査済み。実起動・動画・HTTP/D1の採取は共通固定版契約受領後に行い、存在しない成果を報告しない。現在のSSR REDはunknown UIに操作がないことだけを示し、親中継のquota不具合を再現したことにはならない。

## 起動・停止と連続動画の手順

1. 親から検証済みPR124契約、正確なhead、依存順、通常merge許可を受領する。製品pathは親確認済みの上記10件とする。専用WTがcleanか自分の準備差分だけであることを確認し、許可された通常mergeだけを行う。reset/rebase/force pushで兄弟変更を消さない。
2. 上流の起動契約にある既存local previewを使う。port、起動引数、D1保存先は契約未受領のため未確定。ここで推測コマンドを新設しない。開始前にURL、プロセスhandle、固定head、使い捨てD1の識別子を記録する。
3. loopbackの専用originだけへ接続する。既存合成ユーザーでログインし、非先頭の所属園を選ぶ。通常 `/ai/mail` を使い、共有fixture画面だけでは合格にしない。
4. 記録開始→生成前手動編集→明示引継ぎ→初回POSTをサーバーへ通し応答だけ喪失→unknown表示→明示確認→同Run表示→手動編集一致→保存→reload→コピー/共有、を一本の連続動画へ残す。HTTP/ブラウザと同じD1を並行観測し、別runの証拠を混ぜない。
5. reload後bodyなし解除、202後GET-only、連打/切替/401/旧実200、409/保存不明/20版/snapshotは同じ固定headの補助証拠にする。失敗注入前に副作用がサーバーへ届いた事実をHTTPとD1で確認し、単なるリクエスト遮断を応答喪失と呼ばない。
6. 全HTTPのmethod/path/status、idempotency-key、正規化body、Run/Draft/revision/Version/snapshot、Provider ledgerとcredit予約/精算を照合する。秘密値や実データを記録しない。動画/ログはGitへ入れない。
7. 自分が起動したhandleだけを停止する。兄弟プロセスや共有D1を停止/削除しない。停止結果と残存プロセスを確認する。

最終headでpnpm verify、同一入力のSol/high独立2レビュー、CI、通常画面の新しい連続動画、D1照合を揃える。新しいmail PRをIn Reviewへ進め、Issueをコメント後に再取得する。旧PR122動画・旧verifyは新復旧を証明しない。契約待ちの先行準備をDoneへしない。
