# 指導要録の受付不明復旧・検証記録

## 対象と現在地

HIRANO-478の通常画面 `/ai/youroku` を対象とする。基準mainは `17e8a17a021d08a527d5086ec4854253194e68f7`、専用branchは `codex/HIRANO-478-youroku-acceptance-recovery`。冒頭から後続検査までは準備時点の記録を保持している。今回の実動作結果は末尾に記載する。実Provider等を含む機能全体の完了報告ではない。

編集範囲の `apps/client/src` は親調整役の誤記と確認された。正しい配置は `apps/client/app`。共有API、`text-generation`、`shared-form`、DB、共通fixture、exportの正本はHIRANO-472が担当する。

未統合PR124の観測版は `73e7b734bc14f5e687b077253b54dbeb0919301a`。親から、受付確認後の手動編集引継ぎと、再生成の受付確認後に実quota429となる場合の親Run選択に問題があると報告された。この受領情報は、この基準mainでのローカル再現とは区別する。検証済み修正版と具体的な通常merge指示を受け取るまで取り込まない。上流がmainへ着地していることは、consumer開始の必須条件ではない。

## 要録固有の編集範囲

変更は次の9パスに限定する。必要なファイルだけを使う。

- `apps/client/app/youroku-compose/components.tsx`
- `apps/client/app/youroku-compose/editor.ts`
- `apps/client/app/youroku-compose/model.ts`
- `apps/client/app/youroku-compose/navigation-guard.tsx`
- `apps/client/app/youroku-compose/styles.css`
- `tests/youroku-compose-ui.test.mjs`
- `tests/youroku-generation.test.mjs`
- `tests/youroku-screen.test.mjs`
- `docs/verification/hirano478-acceptance-recovery.md`

`apps/client/app/routes/youroku.tsx` は読取対象とする。共有側への要求は独自APIや保存storeで補わず、具体的な不足として担当Issueへ記録する。

## 固定mainで再現した不足

初回生成の実POSTを202まで完了し、ブラウザへ渡す応答だけを失わせた。同じタブでは手動文案が残るが、受付確認と解除の操作がない。reload後に元の非先頭園を選び直しても同じ状態となる。この2ケースは期待失敗として取得済み。

追加検査では初回生成後の3欄を編集し、V1を保存した。再生成の実POSTが202となった後に応答を失わせると、元AI出力と保存editorが画面から消え、手動3欄がすべて空になる。親RunのURL、D1下書き、V1、元AIは残る。画面上の値保持と明示復旧操作の2条件が期待失敗となった。

同じD1で親Run `afb80291-caf9-439f-b6e5-bfe288cd8ccd` と子Run `bf9c961a-83b9-4c23-804a-374a8986c997` の関係を確認した。Draft `0153852a-41e2-4631-8c5a-9cb67db20b38` はrevision3、Version1。Run2件、結果2件、Draft1件、版1件、snapshot0件。server-owned Mock Providerは2回、各credit1・hold0、応答喪失後の追加POSTは0件。

これは保存データの削除ではなく、受付不明時の表示と引継ぎを調べるためのREDである。修正後の合格ではない。初回の補助が公開APIにない `parent_run_id` を比較して止まった原本も保持した。補助だけを直し、別の使い捨てD1で親子関係を照合してREDを完了した。

原本と再実行可能な補助はGit管理外の `tmp/hirano478/acceptance-recovery-prep-20261018/` と `tmp/hirano478/acceptance-recovery-prep2-20261018/` に置く。動画と合成DB出力をGitへ追加しない。

## 生成試行に属する値の保持条件

生成試行には、本人、園、機能、親Run、引継ぎ選択、文案・注意点・修正候補、元AI、共有editor targetが属する。受付キーと送信本文は共有層だけが保持する。

受付不明は確定拒否ではない。要録側の準備を以前へ戻すかどうかは、確定拒否、受付不明、受付確定を区別して判断する。202後のGET失敗も受付不明と分ける。

| 状態 | 要録側が保持するもの | 次の操作 |
|---|---|---|
| 送信前・送信中 | 引継ぎ選択、3欄、親Run、元AI、editor target | 共有側の受付結果を待つ |
| 受付不明 | 同じ試行の値と保存済み親の表示 | 利用者が明示確認、または警告後に明示解除 |
| 受付確定 | 同じscopeと親Runに対応するreceipt、3欄 | 正しい新artifactへ初期値を渡す |
| 観察失敗 | 確定Run、receipt、引継ぎ値 | 同じRunへGETだけを再実行 |
| 確定拒否・quota拒否 | 親Runと保存済み編集 | 入力を回収し、利用者の別操作で再試行 |
| 本人・園・機能切替 | 旧scopeの応答を新targetへ渡さない | 復帰時の扱いは検証済み共通契約に従う |

送信時点のsnapshotを固定する案と、既存 `Inheritance` の未確定nodeを保って確定receiptの時点で値を束縛する案を比較対象にする。前者は送信中の編集可否を明確にする必要がある。後者は既存の退避構造を使えるが、callbackの時点と保存editorの操作状態を照合する必要がある。共有契約受領前に方式を決めて実装しない。どちらも空文字を未編集扱いにせず、改行・末尾空白と4096 codepoint上限を維持する。

## 後続検査の受入条件

既存の[共通テキスト契約](./hirano472-text-contract.md)と[要録接続計画](./hirano478-text-flow-plan.md)を基礎に、次の条件を新しい固定headで検査する。

| 操作 | HTTP・通常画面・同D1の照合 |
|---|---|
| 同タブの受付確認 | 同key・完全同body・同path・同親Run、同じRun、Provider1、credit1、新規keyの余分なPOST0 |
| 本文を失ったreload | 同key確認ができないこと、重複警告付き明示解除、解除だけではPOSTもProviderも増えないこと |
| 202後の観察失敗 | 同RunへのGET-only回復、入力と手動3欄の保持 |
| 再生成の受付確認後quota429 | 親Run表示と保存値が残り、別の明示retryがrun_selectedで閉じないこと |
| 連打・操作中の切替 | 二重確認、二重解除、保存中の切替を防ぐこと |
| 認可・古い応答 | 本人・園・機能切替、Session401、旧実200遅延を新画面へ適用しないこと |
| 保存・共有 | 型付き3欄、原AI不変、revision409、保存不明時の値回収、20版、固定snapshot |

通常画面の入力→確認→Mock生成→編集→明示保存→非先頭園reload→復元→コピー→共有と、変更した復旧操作を連続録画する。最終head、Run、Draft、revision、Version、Snapshot、保存値hash、動画path・hash・bytes・再生を突合する。録画対応補助の構文検査だけで、録画完了や復旧成功とは扱わない。

先行準備では要録27テストが成功しているが、最終差分の `pnpm verify`、同入力Sol/high独立2レビュー、最終head CI、新しい連続動画、新PRは未実施。実装後に揃える。実Provider品質、費用、本番公開、runnable化、iOS実機、保持方針の元受入も未達のまま残す。

## 共通修正版の取込と固有接続

親の具体的許可により、Draft PR125の固定 `bc5fd97745de4dfa7afae22b5a9227b2c8eb5502` を準備branchへ通常mergeした。旧PR124観測版や中間版を直接取り込んでいない。PR125はmain未着地の依存であり、consumerのPRだけで独立にmainへ取り込めるとは扱わない。

既存Inheritanceを同じ生成試行のtokenとして使い、元callbackをそのtokenへ束縛する。`accepted` と `acceptance_unknown` では準備を残し、確定拒否では該当試行だけを戻す。受付確認は元callbackを保持する共通 `confirmUnknown()` を引数なしで呼ぶ。現在client・親Run・editor target・試行が一致しないcallbackは適用しない。無関係なRunへの移動と履歴POPで古い引継ぎを破棄する。

本文が残らない場合だけ、重複し得る警告と確認checkboxを伴う明示解除を示す。解除は共通 `discardUnknown()` だけで行い、成功前に準備を捨てない。操作直前のrefで連打を止め、確認中の園・画面移動は操作完了まで止める。確定202の観察失敗は従来のGET-only再確認を使う。

受付不明中も親の保存editorを保持する。保存競合や保存結果不明があれば、共有editorの再読込と未保存値の回収を先に行える。共有editorの操作中に受付確認を開始しない。要録側に本文保存や独自pollを追加していない。

この節は実装の意図であり、最終固定版の検査結果は担当IssueとPRの証拠へ記録する。前節のREDと旧証拠はそのまま保持する。

## 受付復旧の実動作結果（2026-10-18 JST）

製品コードは `232313902947494c9ccb2ec45321b490efab93f5` に固定し、通常routeとserver-owned localhost Mock＋使い捨てD1を使用した。共通専用画面だけの成功ではない。

| 条件 | 通常画面で確認した結果 |
|---|---|
| 初回・再生成×応答喪失1回／2回 | 同key・完全同body・同pathの明示確認で同じRunへ復旧。反復unknownでも3欄を保持。確認連打で余分なPOSTを出さない |
| 確定202後のGET喪失 | 同じRunへのGET-only再確認。追加POST0 |
| 再生成の確認が実quota429 | 親Run・元AI・3欄を保持。次の明示生成は別keyで429となり、run_selectedで閉じない。独立D1はRun1／Mock Provider1／credit1／hold0 |
| 本文を失ったreload・園往復 | 確認を出さず、警告とcheckbox後の解除だけを許可。解除による追加POST0 |
| 保存中・確認中 | 同期guardで確認連打と移動確定を遮断。親editorの保存競合409・保存応答喪失・保存後auth応答喪失から最新未保存編集を回収し、その値で復旧 |
| Session401・本人切替中の旧実200 | 追加生成や古い文案のコピーを許可せず、旧editorと元AIを閉じる |
| 保存・復元・共有 | 3欄の型、空欄、改行、末尾空白を保持。明示V1と非先頭園reload、復元、コピー、固定ShareSnapshot、元AI不変を確認 |

現在版のHTTP検査137応答も成功した。明示保存21回後に最新20版を保持し、自動保存・復元・共有で版数を増やさない。改変入力・revision409・別本人・別園・Session切れの拒否を確認した。旧検査時からDBと契約のtreeが変わっているため、旧137応答は再利用せず実行し直した。

初回の補助検査1件は、未編集の空欄を明示編集済みの空欄と取り違えた期待値で停止した。失敗のログ・画面・動画を保持し、空欄へ明示編集する手順に直して同じ製品コードで再実行した。修正後は空欄も保持した。失敗原本を成功へ書き換えていない。

同入力のSol 6.1/high独立レビュー2本は指摘0件。両方のturn_contextで要求モデル・effortと一致を確認した。内部推論深度とOS強制readonlyは観測済みとしない。

検証原本と再実行補助はGit管理外 `tmp/hirano478/recovery-bc5-20261018/` に保存する。実Provider品質、実費、本番、runnable化、iOS実機、保持方針の受入は未達。PR125は未統合依存のまま、旧PR124を保全する。この作業からmainへmergeしない。

通常の要録・メール・製作レシピの3画面を往復し、別々のRun・Draft・保存値を再取得して分離を確認した。追加受付POSTは3件、余分な生成は0件。共有側と他consumerの製品ファイルは編集していない。

連続動画は69.16秒、1280×900、5,760,669 bytes。SHA-256は `71e81ae6fdf28fd5f27d1dd8fc767761d5c22f64235a78b4cf3ee6d42005abe6`。復旧確認・GET-only再確認と、入力から編集・保存・reload・復元・コピー・共有までを含み、全体decodeと代表フレームを確認した。動画はGit管理外に保存し、PRへの添付は親調整役のGUI操作と読戻しが済むまで未完とする。

実動作の製品コードは上記SHAに固定した。以後の文書のみの更新は製品blob一致で適用範囲を照合し、必須検査・最終head CI・D1監査・PR添付の確定結果は担当IssueとPRへ記録する。未統合依存と未添付動画を解消前にマージ可能とは扱わない。
