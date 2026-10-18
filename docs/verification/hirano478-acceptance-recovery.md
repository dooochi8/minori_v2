# 指導要録の受付不明復旧・検証準備

## 対象と現在地

HIRANO-478の通常画面 `/ai/youroku` を対象とする。基準mainは `17e8a17a021d08a527d5086ec4854253194e68f7`、専用branchは `codex/HIRANO-478-youroku-acceptance-recovery`。本書は固有consumerの準備記録であり、復旧実装の完了報告ではない。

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
