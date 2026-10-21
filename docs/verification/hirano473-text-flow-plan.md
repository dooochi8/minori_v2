# HIRANO-473 メール返信の接続・検証計画

2026-10-17 JST。担当の専用worktreeは `/Users/norihitohirano/.codex/worktrees/hirano-473-mail-flow/minori_v2`、branchは `codex/HIRANO-473-mail-flow`。入力baseは `f1cd4a7e20744ae11987ff207c2eeee55da2e3b9`。origin/mainも同じSHAと再取得確認した。共有checkoutのlocal mainは `30e886e719f2253e6b7b55176031fda7f1c91fac` のままで、書き換えていない。

## 今回の範囲

入力、確認、ローカルMock Run、構造化出力、編集、明示保存、reload復元、件名と本文のコピー、共有snapshotを接続する。実Provider評価、費用発生、本番公開、送信、iOS実機合格は含まない。production manifestの `runnable:false` と通常受付の拒否は維持する。

共通のAPI、client、dispatch、router、DB、contract index、shared-form、lockfileはHIRANO-472が所有する。473は検証済みcheckpointを親から受領してから通常mergeで取り込み、メール固有のconsumerを実装する。存在しないDraft HTTPを推測した実装や独自の永続storeを作らない。

## 工程

- [x] Issueを再取得し、Team hirano / Project minori_v2を確認する。
- [x] 専用managed worktreeと担当branchを確保し、IssueをIn Progressにする。
- [x] howで現行のメール入力・元出力・編集境界を追う。
- [x] architectのGroundとSketchを実施する。独立2案とcross-judgeからRun別編集bufferを採用した。Implement照合は以下に記録する。
- [ ] メール固有差分を実装する。担当チャット自身が単一の実装ownerとして書き、独立レビューで担当を分ける。
- [ ] 受入条件を実HTTP、local D1、実ブラウザで検証する。
- [ ] 同じ固定headと受入条件に対する独立した2レビューを完了する。
- [ ] pnpm verify、最終head CIを確認し、PR作成・添付、Linear記録・In Review・読戻しを行う。

現時点のthroughput checkpointは次のとおり。

- Blocking first steps: 472の上流PR、base/head、契約文書、Mock注入方法の固定が画面接続の前提。Stage Aの要件整理と既存契約の回帰検査は進める。
- Independent workstreams: 読み取り調査はexplorer、実装・ローカル検査はこの担当、独立レビューは同じ入力の別contextへ分ける。
- Shared mutable state: 472の共有ファイルと調整storeへ書かない。473の書込、install、検査は専用worktreeだけで順番に行う。ブラウザ使用は親の調整後にする。
- Smallest safe decomposition: メール固有consumerは一担当にまとめ、原AI出力と編集値の保持・認可変更時の破棄を一貫して検証する。共有基盤は別ownerに固定済み。

## 既存実装と保持条件

`packages/contracts/src/mail-reply.ts` は `MailReplyInput` と `MailReplyDraft { subject, body }`、厳密な入出力parser、Prompt、全4言語と全6トーンを覆う7 Fixtureを持つ。既存Fixtureの追加は不要。`executeMailReply` は同parserとPromptを利用し、completed、empty、refused、failed、acceptance_unknownを区別する。

`MailComposeForm` の材料と件名・本文は別stateで、件名と本文の編集は入力確認フェーズを戻さない。元出力は本人・選択園の認可済みRunを取得し、mail / succeeded / settled / textの場合だけ明示操作で本文へ入れる。本文に編集値があれば上書きできず、件名と本文を推測分割しない。この旧plain text取り込みを、構造化された新mail結果の取得と混同しない。

identity、園、sourceRunId、sourceOrganizationIdでeditorをkey付けし、切替で旧editorとコピー試行を無効化する。現在は材料・編集値があれば離脱確認を出す。入力に戻る操作や再生成で利用者の編集を黙って消さないことを接続後も守る。

データの形は原AI出力 `MailReplyDraft` と現在の編集 `MailReplyDraft` を分ける。共通clientが返すRun/Draft/revision/Version/Snapshotの型をそのまま利用し、booleanの組合せで受付不明や成功を表さない。具体的な型・import・操作名は472契約受領時に確定する。

## 要件と検証対応

正本はv0.7の01、03、04、core6、09、11。04に記載されたDraft、Version、Share APIは設計契約であり、このbaseで実装済みとは扱わない。

| 要件 | Test ID | 今回確認する振る舞い |
| --- | --- | --- |
| REQ-APP-01 | T-APP-01 | mailの入力・履歴・結果が他機能と混在しない |
| REQ-APP-02 | T-APP-02 | productionは準備中、ローカルserver-owned Mockだけを有効化 |
| REQ-APP-03 | T-UI-01 | 狭幅と通常幅で入力、結果、編集、コピー、保存、共有を操作 |
| REQ-APP-04 | T-SAFE-01 | 下書き表示を保ち、送信経路を追加しない |
| REQ-CONTENT-02 | T-DRAFT-01 | 原AI出力不変、明示保存だけ新しい版、直近20版、revision競合409、復元は版を消費しない |
| REQ-CONTENT-03 | T-SHARE-01 | 今の下書きからsnapshotを固定、非公開材料を含めず、共有は版を消費しない |
| mail固有 | T-FEAT-01 | subject/body、全言語・トーン、日程・約束の創作禁止、別編集・コピー |
| REQ-ORG-02 / REQ-CONTENT-01 | T-TENANT-01 / T-HISTORY-01 | 本人・園の認可、複数所属の非先頭園でもreload復元、越境取得0 |
| REQ-API-01 / REQ-COST-03 | T-IDEM-01 / T-COST-02 | 同一操作の二重Run・Provider呼出・クレジット消費を防ぐ |

03はsucceededでsettledまたはreconciliation_pendingの結果を認可済みGETで返す。旧画面のsettled限定をそのまま新経路へ複製しない。精算待ちを送信済み、提出済み、精算完了とは表示しない。

共有元は未保存の現在下書きも含み、draft_revisionが競合すれば409。共有、版復元、自動保存で保存版を増やさない。版とsnapshotから元入力やPromptを表示しない。

## 境界と失敗条件

HTTP受付と結果GETを通し、empty、refused、failed、acceptance_unknown、実行中を通常の完成と区別する。Session 401、別本人、別園、非所属、入力不正、draft revision 409、旧scopeの遅延200を検証する。scope変更時は旧本文と旧操作を表示しない。

元のAI出力、編集下書き、保存版、共有snapshotの本文をそれぞれ再取得して照合する。保存・共有の再試行で成功メッセージを捏造しない。具体的なHTTP status/codeの扱いは472の固定契約へ照合する。

## 連続録画と証拠

親がブラウザ利用を調整した後、実アプリをローカルで起動し、非先頭園で入力→確認→Mock生成→編集→明示保存→reload→同園・Run・編集値の復元→件名と本文のコピー→共有snapshotを連続操作する。静止画の結合を録画と呼ばない。

動画はGitへ追加しない。対象SHA、ローカル起動設定、Run ID、Draft ID、revision、Version、Snapshot ID、AI原文と編集保存値、版数、provider呼出数、creditとHTTP POST数を証拠メモへ記録する。動画の絶対pathと再生先をPRへ付ける。実API未使用のMock/local D1検証であることを明記する。

## モデルと工程適用

このチャットのランタイム記録 `/Users/norihitohirano/.codex/sessions/2026/10/17/rollout-2026-10-17T19-02-55-01a14950-81d1-7401-b3a6-0ad70f6af2d0.jsonl` のturn_contextはmodel `gpt-6.1-sol`、要求effort `xhigh`。内部で適用された推論深度は観測していない。読み取り担当はOS強制read-onlyを保証しない。

poteto-mode、how、verify、security-review、search-first、model-the-domain、technical-writing、unslopを適用する。architectのSketchと実装照合は472契約受領後に実施する。共通依存は既存472成果を利用し、追加依存は導入しない。UIの設計・実装確認はplan-design-reviewとemil-design-engを対象の導線だけに適用する。rebase、force、PRのマージ、deploy、本番runnable化は明示の禁止に従い行わない。親が具体的に許可した472依存版だけを担当branchへ通常mergeできる。実Provider品質・本番・iOSは今回のローカル合格から推定しない。

## 受領済みのRun依存と未受領の保存依存

親が明示したPR #120の固定head `2b0387147c1f9a438e044662137e9f4877d71124`、base `f1cd4a7e20744ae11987ff207c2eeee55da2e3b9`を通常mergeした。mergeは `f9894864a7571ec318f27434afeb35bdaa3a114d`、両親は `6ae416e630f76ba3aa362342923b08f6120cd8f7` と固定2b。19ファイルを競合なく取り込んだ。未merge上流であり、mainに取り込まれたとは扱わない。

固定2bはRun/client/codec/loopback fixtureを実装している。Draft/Version/ShareSnapshot endpointとPersistentTextEditorは未実装のため利用しない。次の親指定checkpointを待つ。2bの既知CI失敗（旧8193文字上限期待）を473から共通試験の変更で隠さない。


読み取り調査は `mail_source_grounding` が担当した。ランタイム記録 `/Users/norihitohirano/.codex/sessions/2026/10/17/rollout-2026-10-17T19-04-37-01a14952-0fbb-7161-833b-c161454e4a81.jsonl` のturn_contextは `gpt-6.1-sol/xhigh`。同担当のno-comments監査では、Stage Aの試験追加にコメント・抑制追加なし、削除候補0件、MUST KILLなしだった。独立した最終2レビューの代わりにはしない。

固定2bの契約では共通executeTextFeature wrapperがattemptNumber、AbortSignal、providerRequestIdを扱う。executeMailReplyの既存署名を維持し、二重Provider呼出を追加しない。Stage Aでの署名不足という懸念はこの照合により解消した。


## Stage Bの設計判断

Ground: 共通useTextGenerationが受付キー、POST、URLrunId/organizationId更新、認可GET、scope/abort判定を所有する。consumerは受付を再実装しない。現routeはsourceなしでもraw organizationIdをkeyに含むため、初回生成後のURL追加だけで入力が消える。このkeyを本人・実選択園・legacy sourceへ限定する。

Sketch: Aは単一メール状態機械＋内部遷移ticket、Bは安定した入力Form＋Run別編集buffer。親の採点はA 19/25、B 21/25（確認/保全、認可/URL、共通契約、interface、検証/移行の5軸）。独立cross-judgeもA19/B21でBを推奨した。Aのticketは共通submitが受理Run IDを返さず外部PUSHと厳密に照合できないため不採用。Bをbaseとし、Aのcompleted outcome確認、同一Run再取得で編集不変、空文字編集でもrevisionを増やす条件を採用する。

Usage: FormはuseTextGenerationに確認済みmailInputToWireを渡す。確認と生成を別操作に保つ。共通stateをobserveMailRunで分類し、現在の認可済みRunの原文とそのRunの編集だけを表示する。Run別bufferはForm寿命のメモリに限り、永続store・保存版の代替ではない。生成前の手動slotと旧Runに戻る明示リンクを表示し、再生成前に旧編集が残ることを伝える。

Shape: pureなメール結果分類・buffer遷移をmail-compose内に置き、既存Formが入力、共通hook、表示、コピー認可を統合する。新しい汎用controllerやHTTP層は作らない。結果の原文はロスレスcodecで復号し、parseMailOutputで再trimしない。コピーは空白のみを内容なしとする既存案内を維持し、非空内容の前後空白・改行はそのまま渡す。

認可とnavigation: 非所属URL園は先頭園へ代替せず操作を出さない。初回URLの園追加は実選択園と同じならsemantic scope不変。Run変更時は旧本文/コピーを隠し、新Runの認可GET後だけ該当bufferを表示する。本人/園/source/401でbufferとコピー試行を破棄する。コピーはclient.authorize後にもscope/Run/編集revision/attemptを照合してから実Clipboardへ渡す。園変更は確認後に生成URLを解除し、旧URL園へ再固定されるのを防ぐ。

Tradeoff: Run別bufferのメモリ使用と画面寿命だけの復元を受け入れ、URL遷移ticketと原文/編集の取り違えを減らす。保存後reload復元は次の共通保存checkpointの受入であり、今回のメモリbufferで達成したとは扱わない。

独立案は `/tmp/hirano473-design/a/design.md` と `/tmp/hirano473-design/b/design.md`。explorerの読取専用制約により子は本文を返し、親が独立出力先へ保存した。2候補のruntimeは順に `rollout-2026-10-17T19-28-14-01a14967-b046-74a2-b5e6-2e02bc123fc6.jsonl`、`rollout-2026-10-17T19-28-28-01a14967-e56a-7693-9f07-482f9c0ff633.jsonl`。turn_contextでgpt-6.1-sol/xhighを照合した。同モデルでありモデル多様性の保証ではない。

Implementation reconciliation: 既存Formの公開propsを維持し、必要な状態知識をpure modelへ集める。独立workspace UIへの全面分割は、次の共通保存Editorに置き換える際の転送層を増やすため行わない。BのRun別保全・認可境界は変えない。実装後にHTTP/DB/ブラウザの観測と照合する。

## 検査checkpoint

取り込み前6aeのpnpm verifyはexit 0。基本508、API360、DB15件、fail/cancel/skip 0、lint/境界/型/build成功。検査開始時ea45と6aeで製品/試験コードは同一、文書1行だけ異なる。ログは専用worktreeの `tmp/hirano473-evidence/stage-a-verify.log`。

取り込み後f989はfrozen install、typecheck成功。空きport5493で固定2bのfixture --checkがexit 0。生ログ `tmp/hirano473-evidence/checkpoint-2b-http.log`。原文ログに入力SHAを付けておらず、親記録の実行順と固定headで版を対応付ける。メールconsumer実装後の実ブラウザや保存経路の合格ではない。


## Stage C: 固定保存契約の接続

固定2ee17759bfd3067d7985f94784edc38deedd91b1を通常mergeした。mergeは8cf529bd41c60651507c168913da2b7b824486ca、両親はメール固有版7ad84636296130560ca2bf4ae6d08a7b61f4be96と固定2ee。7adはtypecheckとmail固有39件が成功した中間版であり、保存・共有の受入完了ではない。

2eeではPersistentTextEditorが編集text、revision、Version、Snapshotを所有する。Stage Bの生成後ローカル編集bufferを廃止し、メール側にはRun/artifactのmetadataだけを保持する。生成前の手動編集だけはローカルstateに残す。旧artifactのEditorをhiddenでmount保持し、同じ本人・園でのRun変更では500ms自動保存を中断しない。本人・園・source変更または権限喪失ではFormまたは全Editorを破棄する。別Runの原文・操作は現在の認可GETがcompletedになるまで表示しない。

現契約にはdirty/型付き編集値/次artifactへの明示引継ぎと別コピーの公開口がない。472が追加中の固定契約を待って最終接続する。2ee上の中間接続や静的検査を最終合格にしない。共通コピーは認可GET中の編集に対するrevision照合がないため、旧値コピーの可能性をownerへ記録した。実ブラウザ再現は未取得。共通Editorの4096文字超編集は現在イベントを受理しないため、従来メールの超過入力保持との差も未解決として残す。

構造化されたsourceはcodecで確認したうえで、明示LinkからsourceRunIdを外しrunId/organizationIdへ移動する。既存plain textの本文全体取込とは分け、件名・本文を推測分割しない。保存文言と離脱確認は、生成前の手動編集・未保存変更と保存済みDraftを区別する。


Stage C独立中間レビューは7a73dfd固定版で、legacy source URLの非先頭園復元漏れと、source GETの403/本人不一致が画面全体へ伝わらない点を指摘した。メール側の所属確認・園復元、確認後の園切替時source解除、source認可エラー通知を修正した。共通Editorのhidden化だけでは進行中コピーを失効できない不足は、472 ownerへIssueコメントで記録した。

8ae63adの中間ブラウザ検証は園一覧の待機条件不足で生成前に失敗した。失敗原本はtmp/hirano473-evidence/browser-2026-10-17T10-56-28.606Z、fixtureのログはstage-c-browser-server.log。成功へ読み替えない。検証手順へ園selectorの表示待機を追加した。


上記修正後の型検査は成功したが、最初のmail回帰実行はruntime importの拡張子不足で1ファイル失敗した。原本stage-c-revision-check.logを保持し、.js明示へ修正後stage-c-revision-check-fixed.logでは型検査、mail41件、lintが成功。最初のfixtureはSIGTERM後exit143でD1 dump未取得のため、D1証拠として使わない。

cross-judgeのランタイムはrollout-2026-10-17T19-34-25-01a1496d-597c-7ba0-ac89-5634074f5b4b.jsonl:8、turn_contextのgpt-6.1-sol/xhighを照合した。内部推論深度は観測していない。


caea4a9の全検査は基本試験525件中1件（garden-modelのshellGardenStatus呼出元の静的期待）で停止した。原本stage-c-verify.logを保持する。Shellの表示状態はURL復元前後でkindが変わらないため、mail routeは既存のgardens.stateを渡す形へ戻す。共通試験は編集しない。

同じ版の独立2レビューで、source付き画面からの園切替がquery解除時に再度ガードされ二重確認になる点を確認した。確認済み園切替の同期callback内に限り、同じpathnameでrunId/sourceRunId/organizationIdだけを除く一回の遷移を許可する。別pathname・別source・他queryの変更には使えず、callback終了で許可は消える。取消時には園とqueryを変えない。実ブラウザの追加確認は未実施。

caea4a9のfixture再起動は初期化が完了せず、ブラウザ実行前に中止した。全検査は完了して失敗結果を確定済み。新しい固定版と通常entryによる起動に切り替える。PR #122はdraft、base main、依存#120、作成後attach済み。


Stage Dの型検査とmail＋garden-model関連48件は成功（stage-d-check.log）。起動切り分けは通常entryでreadyを確認したがdirty=trueのため受入証拠には使わない。OS signal終了は130/143でdumpが残らなかったため、最終検証用は専用TTYの標準入力からfixture登録済み終了callbackだけを呼び、使い捨てD1のdump完了を確認する。製品・共通fixtureソースへの変更はない。


### 固定契約f50の取り込みと旧版証拠の終了

親から2026-10-17 20:24頃JSTに固定 `f50aaf8fd5466d91229ec7865f2702e952b06fe8` の通常mergeだけが具体許可された。mergeは `29cf1ed26c28f2bf40d40dcb403b6e90aa3fa6fd`、両親は `6d5531c5c0aba9d9f4a7968aff18a65b51b4f9d3` / `f50aaf8fd5466d91229ec7865f2702e952b06fe8`。15ファイル353追加77削除。競合なし。共有ファイルの独自編集なし。

6dの全verifyは基礎526/526成功、API検査中に新入力への移行のため専用cwdを照合して中止した（exit143）。全体成功ではない。ログ `tmp/hirano473-evidence/stage-d-verify.log` と中止記録 `stage-d-superseded.json` を保持。6d独立2レビューは指摘なし。実ランタイムはreview_1のturn_context line203、review_2 line247でSol6.1/xhighを照合した。

6dブラウザ1回目は園ラベルの完全一致指定で失敗。実DOMのlabelには園名も入りexact指定が不適切だった。2回目は無視対象の補助に変更内容とSHA256を記録して再試行し、確認だけPOST0・Run succeeded/settled・初回Draft作成まで到達したが、共通編集欄のlabel完全一致指定でも停止した。成功した保存・reloadの録画として扱わない。失敗原本は `browser-2026-10-17T11-15-57.165Z` と `browser-2026-10-17T11-20-02.425Z`。終了処理の待ち時間を停止の失敗と推測したが、最初のPIDは照合時点で既に自然終了しておりkillは実行していない。

同じ6d fixtureのstdin終了callbackからD1 dumpとexit0を取得。`stage-d-server.log` に1 Run / 1 immutable result / 1 Draft / 0 Version / 0 Share / 1 quota、Mock Provider1回を記録。Run `6c569712-e648-403c-844d-fc8d3ae86055`。旧fixtureにはfixtureStopped行がないため、新契約の終了証拠と同一視しない。

新consumerは単一の表示targetに絞り、Run切替時に旧targetをUnmountして遅延copyを失効させる。旧Runの編集は永続Draftから戻し、dirty中はRunリンク・再生成を待機させる。履歴の移動を選ぶ場合は既存の破棄確認へ接続する。readonlyのonChange snapshotを引継ぎ判断に使い、controlled値としてEditorへ戻さない。

共通hookはRun IDを返さない。メール側は自分の生成操作中、同pathname・同園・元Run一致・他query不変のPUSHだけを受付後のURL遷移として対応付ける。POP/REPLACE/別園/他query変更では未適用seedを破棄する。生成中の旧Runリンクは表示しない。対応Runが認可GETでcompletedになってから、利用者が保持を選んだ値だけをそのtargetの初回seedへ渡す。受付不明・失敗・外部遷移・本人/園/source失効では適用しない。空欄・空白を加工しない。

これはf50への接続実装中の記録であり、最終型検査・全体verify・実HTTP/D1・ブラウザ全通し・最終独立2レビュー・CIは未達。


f50接続後の型検査・メール/園関連51件・lintは成功（`stage-e-check.log`）。これだけで全体受入を完了しない。読み取り調査agentのruntimeもturn_context line231でSol6.1/xhighを照合。generatedのreadonly snapshotは保持判断だけに使う。入力→元に戻すの間に旧値autosaveが進んでいる場合、dirty:falseだけで安全とは判断できないため、同targetの値変更後は保存確認revisionの増加とdirty:falseまで結果切替を待つ。autosaveが始まる前に元へ戻した場合は明示「版を保存」で確定できる。通常履歴移動の破棄確認もこの未確定状態を対象にする。


### 固定bc2の確認と検査補助の修正

`bc2b3b15b15be0b0bc9dd9301fdf88d744c91ca1` は715のメール製品コードと同一で、型/関連51件/lint/buildの対象コードに差はない。独立2レビューは同bc2固定版で指摘なし。runtimeはreview_1 line274 / review_2 line312のturn_contextを親自身が読み、gpt-6.1-sol/xhighを照合した。実動作の代替にはしない。

初回生成前の件名 `  生成前の手動件名🌱  ` と本文 `\n生成前の手動本文を保持します。\n` は明示保持で初回Draftへ一致した。編集/明示保存/同園同Run reload/追加生成POST0も成功。中間coverageの59.84秒連続録画はreadyState4、再生位置1.526秒、errorなしで再生確認済み。原本 `tmp/hirano473-evidence/browser-2026-10-17T11-42-53.943Z/`。通しのコピー/共有を含む合格ではない。

別の通し試行は保存版1の復元まで成功後、コピー検査で停止した。1回目の実clipboard読取は期待値一致、直後の2回目は空だった。原因は未確定。headlessで実write/read能力は別途成功した。検査補助は期待値を観測した一回の実read値をその場で保存する形へ修正する。navigator APIの置換や偽のコピー成功は使わない。原本 `browser-2026-10-17T11-39-52.760Z`。

全verifyは基本536件中534pass/1fail/1cancelledで停止し、API/DB/build未到達。既存IndexedDB pending-open試験は50ms内に目的の例外を得られず、単独再検査20件は成功。既存PNG40MiB境界は10秒timeoutで、単独でも14件中12pass/2cancelled。共通ソース/試験は変更しない。ログ `stage-e-verify.log` / `stage-e-indexeddb-recheck.log` / `stage-e-png-recheck.log`。全体成功として扱わない。


### high再開と保存待機の切り分け

2026-10-17 21:09 JST再開。own runtime `rollout-2026-10-17T19-02-55-01a14950-81d1-7401-b3a6-0ad70f6af2d0.jsonl:2525`、turn `01a149c3-ddbe-7f33-9a70-a4e4c838d9f4` のmodel gpt-6.1-sol/effort highを実照合した。過去のxhighレビュー証拠は変更せず、新規子を起動していない。引き続きpoteto-modeの機能playbook、debug、verifyの入口を適用し、共通owner境界を維持する。

0fのCI39030351184は成功（GitHub再取得）。local失敗原本とは区別する。0f通常画面の通し試行は、保存版1を作成してreload後、件名/本文へ一時変更した際に復元ボタンがbusyのまま30秒で検査が終了した。D1は件名だけのautosave revision3まで、本文の後続saveは未確認。製品欠陥と脚本待機時間のどちらかはまだ確定していない。検査補助の既定待機を120秒へ揃え、HTTP開始/応答時刻を記録して同じ手順を再現する。製品コード/共通保存処理には変更しない。

0f fixtureは正式stdin stopで6表dump、fixtureStopped/disposed、exit0確認済み。1 Run/immutable result/Draft/Version/quota、0 share、Mock Provider1回。ブラウザはexit1で原本 `browser-2026-10-17T11-56-05.922Z` にpartial.webm/result.jsonを保全した。正常操作の録画として使わない。


### 検証側の待機・本文取得の訂正と狭幅の実不具合

前段の「最初のclipboard読取が期待値一致」は誤りだった。使用中Playwright1.62.1の実装 `playwright-core/lib/coreBundle.js:23886` は `const success = predicate()` のPromise自体をtruthyとして終了する。非同期predicateの解決値がfalseでも待機が終わり、検査側が一致したと解釈していた。期待値を実際に観測した証拠ではない。実clipboardを逐次page.evaluateで読み終えてから比較する手順へ訂正した。コピー前に異なるsentinelを実writeし、同じ読取値を保存して比較する。navigator API置換なし。過去の誤説明はこの訂正で更新し、元の失敗ログは保持する。

HTTP本文取得は実エラー `Network.getResponseBody: No data found for resource` を捕捉した。UIで保存版を表示できても補助のresponse.jsonが失敗するケースがあった。HTTPstatus/本文取得失敗を原本へ残し、画面が使用したDraft ID・artifact pathから、同じ本人/園の実GETで保存値・復元値・snapshotを再取得して照合する。元の捕捉イベントに成功した架空bodyを埋めない。本文捕捉自体も15秒で区切る。

9f固定の診断補助（hashはresultへ記録）は、生成→編集→明示版1→同園同Run reload/追加POST0→版1復元→件名/本文の実コピー完全一致→現在Draftの園内snapshot GET一致まで成功した。その後390px幅で横overflowを実検出し全体はexit1。原本 `browser-2026-10-17T12-19-09.787Z`。Run85ef3d4d-a550-4d8c-bbd3-e508b54afde4、Draft0949d5e5-5b7e-4a4c-8dc7-32ca02d5cdd7、Snapshot10908c47-2093-4e1b-882b-eb226f698a69。これは全フロー合格ではない。

横overflowは共有snapshotのpreが一行のJSONを保持し、gridの最小幅を広げていた。メール固有wrapperとpanelだけmin-width:0/overflow-wrap:anywhere、内側preだけpre-wrapを指定する最小修正を行う。共有CSSは変更しない。mobile-nativeは狭幅・改行の観点で適用し、実機のタップ/キーボード/safe areaは未検証。zoom制限や依頼外の共通挙動は追加しない。新固定版の通常画面で再検証する。


### Stage H: 通常mailの完走と独立レビュー

69e55b4/f50固定の通常routeで、非先頭園→確認時POST0→生成→編集→版保存→reload追加POST0→版1復元→件名/本文実clipboard一致→immutable共有→390px幅overflowなし/keyboard focusを連続実操作した。45.08秒動画はreadyState4/currentTime1.518/errorなし、1280x800で実再生済み。原本 `browser-2026-10-17T12-25-02.531Z`。Run ec25e1a8-c410-4725-95c5-eeeac49f8ccc、Draft f9312e75-f231-40fc-b61d-76b3e18beeb8、Snapshot 9d265c69-3a60-47af-8a9d-6ba69536b570。初回manualの明示保持/破棄はそれぞれ別Runで保存/reloadまで成功（12-33-25.414Z / 12-33-53.624Z）。

同じD1のHTTP補助は直近20版、版を増やさない復元、stale409、元AI原文不変、空件名と実改行の保存、別園/本人/未認証拒否、園内/管理者共有とrevoke、Run/Draftの冪等再送、empty/refused/failed/unknownを確認した。境界browserは認可待ちの最新入力copy、空欄/改行seed、対象変更後の旧copy抑止まで成功し、401画面待機でtimeout。切替先と切替元の本文が同じ場合、値一致だけでは新Editor準備完了を保証しないため、対象Draft revision表示と保存完了を待つよう補助を修正する。全境界合格とはしない。

Sol6.1/highの独立2レビューは69e/f50を同入力で読み取り、両者ともdirty:falseからの版保存/復元busy通知不足を指摘。2本目は初回受付前error後のmanual復帰漏れも指摘した。実turn_context L8を親が照合（review1 01a149d1-5110-7672-ae52-a76539fab8c9 / review2 01a149d1-8a97-7ef0-a8fd-9bce0cb15138）。実ブラウザの最小再現で、restore実200保留中に再生成dialogが開くこと、初回認可通信失敗ではRun=null/POST0なのにmanual欄が戻らないことを確認した。前者は共有ownerへ進行状態公開の契約要件をIssue473に記録し、独自共有修正はしない。後者は既知errorかつRun=null・認可拒否以外でもmanual編集を有効にし、再試行の保持確認へ戻す。

Stage Hはstdin stop/同D1 dump/fixtureStopped:true/disposed:true/exit0を確認。実行前期待（UI401以降5ケース未実行を除外）とProvider9/Run9=success5,failed3,pending1、immutable結果5、Draft5、Version22、Snapshot3=active2/revoked1が一致した。成功5はuser credit1ずつ、失敗3はrelease、unknown1はreconcileで未確定。合成原価quoteを実原価や0円としない。実Provider/実機/本番は未検証。旧69eの全verifyは新版取込により未開始で、最終統合版で実行する。

### Stage I: 固定379の通常取り込み

親が許可したPR120の固定379cac68e27dad4760963c0b9e1de3287628086aだけを通常mergeし、fc796a574970a5db99064433b8ca88ccde1f4cf3を作成した。両親は69e55b4と379cac6。共有4パス（session test/persistent editor/契約文書/IndexedDB test）は379のblobと全一致、メール固有19パスは69eとの差分0、競合0。`stage-i-merge-audit.json`にblob/両親/保持パスを保存。Clipboard拒否を保存エラーに波及させない上流修正が目的で、busy公開契約はまだ含まれない。通常画面の新build・copy拒否後の保存継続・固有回帰・全verify・最終2レビュー/CIはこれから実施する。


### Stage Iの実動作結果と補助の訂正

bf68229/379固定の通常mailは全通し操作と11.24秒動画の実再生（readyState4/currentTime1.521/errorなし）まで成功。原本 `browser-2026-10-17T12-39-10.688Z`、Run fa406421-893e-4dba-95a0-de37bb30bd0f、Draft 6fe63902-8bfa-4a2e-9395-228d9391f98c、Snapshot 0dbcd344-a992-4720-8aee-e4b22d0e83b4。初回manual保持と破棄の保存/reload/追加POST0も同じ固定版で成功（12-46-48.849Z / 12-51-47.736Z）。

最初のrecovery補助はfeature.available確定前に認可通信を切断し、availableの確認自体を失敗させて生成前にtimeoutした。原本を保全し、利用可の見出し確定後に注入するprivate補助（SHA256 fcdfd49680818e1faea48802bb00601543e3bd5dbab223e6e07825c017e4f921）で再実行した。受付前error/Run=null/POST0でもmanual2欄の原文を表示・編集でき、再試行の保持確認を経て新Draftへ正確に初期保存できた。さらに認可後のClipboard NotAllowedErrorを注入し、編集/版保存が有効、自動保存revision2、reload本文一致、追加生成POST0を実証。OSの権限UI拒否そのものは未検証。この補正をtracked helperへ反映する。

Stage H/IのUI401待機timeoutは、実Draft401を返しても元のブラウザSessionは有効なままで、親shellの再認可により正当にEditorが再表示されたのに、一時的なmail固有見出しを固定で待っていた補助の期待が原因だった。実401がHTTPに記録されている。Editor準備待機の追加だけでは解消しなかったことも保持する。補正したprivate境界（SHA256 82f5b8cf54a8ba75acf4059aa2e9cde1185b62357ab3071b9c2cdb816e207022）は、同じAPIへCookieなしで取得した実401を返す前にcontext Cookieも破棄し、Session再確認でも未認証となる整合した失効条件へ揃えた。Editor消去/clipboard不変、その後の実ログインを確認し、empty/refused/failed/unknown/受付後認可失敗のUI分類とunknown reload時のPOST不増までcore assertionsが成功。旧失敗原本は削除しない。修正をtracked helperへ反映する。

実HTTP補助も統合後の版で全成功。全試行を含む実行前期待と同じD1採取がProvider16/Run16=success8,failed6,pending2、AI結果8、Draft7、Version22、Share3=active2/revoked1、quota16で一致した。元AI/最終Draft/Snapshot、Run→artifact→Draft→Versionの関連、clipboard拒否後Draft revision2/Version0、成功credit各1/失敗release/unknownreconcileを照合。受付後認可失敗のUIはrunId:nullでもDB側に成功結果があり、両者を混同しない。stdin stop、fixtureStopped/disposed、exit0を確認済み。追加1Runは最初の境界補助の再生成分として期待へ明記し、未実行ケースを0や成功で埋めない。原本 `stage-i-expectations.json` / `stage-i-d1-audit.json`。

ここまでの共有blobは379のまま。復元/明示保存busyの公開不足は未解決で、最終In Review/Doneではない。補助・文書だけの次commitでは製品treeのbf一致を照合し、実操作証拠の版対応を明示する。正規の全verifyと最終head CIは継続する。


### Stage L: 固定A/B/C回復契約の接続

親が正式中継したPR120固定5b7dd69f64b0f734231998a70fd46c68173aedfaだけを通常mergeし、270b2c72fbc8267fb640c98d36cb9912dd65d033を作成。両親はa70e6c6/5b7dd69。変更10パスの上流blob一致、メール固有9パス保持、競合0、cleanをstage-l-merge-audit.jsonへ記録した。main未mergeの依存である。

AはonChangeのtarget/ready/operationを同期refと表示stateへ保存し、全操作中を再生成・履歴・確認後離脱のhandlerでも閉じる。BはURLのPUSHからRun IDを推定する旧handoffを廃止し、同期onAcceptedで最新の明示保持値をreceiptへ結ぶ。ready.target参照一致・client一致・成功result.referenceとeditor artifact一致だけをseedへ渡す。保存済みDraft優先は共有Editorが守る。観察失敗はreceiptを残し、現在targetのGETだけ再確認する。別activationや認可/unknown/不正結果では引継ぎを使わない。Cは正規quota noticeを表示し、手動入力・親Run/Editorを保持したままexplicitだけ通常ボタンの再試行を許可する。storage_blockedは共有lockを維持し、POST前storage_unavailableは未送信の案内を表示する。

Blocking first steps: 専用head/clean・上流remote固定・Issue・両親/blobを先に照合済み。Independent workstreams: 状態接続とhook/Editor寿命が結合するためmail実装は単独owner。Shared mutable state: 共有single owner472のソース/fixture/試験は独自変更しない。Smallest safe decomposition: 固定公開契約へ固有consumerだけを最小追従し、実装後の独立2レビューを分離する。既存の設計比較・how/security/UI判断は再利用し、契約が既に固定されたため別の設計パネルや新依存探索は行わない。rebase/force/PR retargetは行わない。

ここから新型/関連検査、通常route build、initial/regenの202後GET喪失→GET-only再確認→手動seed保存/reload、restore pending中の切替禁止、quota1の実429・前後全10表不増、認可/unknown/遅延遮断、同D1・新連続録画、全verify/最終CI/独立2レビューを取得する。a70のCI915成功と旧local失敗原本は歴史として保持し、新版の全体成功へ読み替えない。


### 2026-10-17 23:34 JST 0cc境界失敗と修正

0cc固定の通常通しは成功したが、明示保持した空件名・空白改行本文のseed比較はGET-only回復用とquota用の両方で失敗。429は未到達。失敗原本stage-m、独立2レビューの未ready移動/保存失敗/再生成POST待ち復元競合を成功へ読み替えない。fixture2本はstopで10表dump/dispose/exit0。

一時診断build（dirty:true、stage-n-diag-*）で、onAcceptedのpreserve:true、receipt.target参照一致、最新保持値を確認したのにseedがundefinedとなることを再現。AiRunTextResult.kindは任意で、共通parserはreference/contentへ正規化するため、mail側のkind===text判定が原因。共有parserは変更せず、メール側で非imageの確定textを受ける。診断consoleは削除。通常source panelの同判定も合わせた。

非readyの切替リンクを閉鎖し、同期refでloading/操作中の移動を停止、unavailableでは未保存保留を維持し明示破棄確認を要求する。再生成受付待ちは同じEditorを保持したままdisabled fieldsetで後発編集/復元操作を閉じる。既存同期onAcceptedでの最新値読取と正式receipt束縛は維持。コードを単独ownerで順次修正し、独立2レビューと同じ通常画面/D1で再実証する。

### 2026-10-17 23:41 JST 4a15c8b動作証拠

製品固定版4a15c8b589faddb561e777bf620de376e11cfef4、上流5b7dd69、Node24.11.0、通常build（共通診断画面ではない）で以下を確認。型/lint/mail46件/build成功。独立Sol6.1/high 2レビューはcritical/warning/nit各0、開始終了head/clean一致。runtimeはreview1 turn01a14a47-de11-7bc2-bc6d-94076c4a9ba3のturn_context175、review2 turn01a14a48-075b-7722-a82a-d1aba4e3d58cの230を親が実読照合。静的レビューと動作証拠は区別する。

- 通常入力→確認POST0→生成→編集→版保存→同園/同Run再読込/追加POST0→版復元→件名/本文の実Clipboard完全一致→immutable共有→390px/focusが連続成功。原本browser-2026-10-17T14-34-55.679Z。初回の新AI結果を使う明示選択もbrowser-2026-10-17T14-38-03.903Zで成功。
- 端末setItem失敗でPOST0と編集可能な手動値を維持、復旧後の明示保持再試行、認可成功後Clipboard NotAllowedErrorから編集/自動保存/再読込が成功。通常sourceの園切替取消/単一確認、実200遅延コピーの最新値、明示regenで空欄/実改行保持、対象変更後の旧コピー中断、実401とCookie破棄→Editor消去、empty/refused/failed/unknown/後段認可失敗が非完了表示。main原本のrecovery/boundaries。
- checkpoint-recovery-2026-10-17T14-37-30.225Zで初回/regenの202後GET喪失→GET-only再観察、追加POST0、空件名/改行seedの同Draft再読込、Draft作成POST前loading時の履歴移動停止、実復元200保留中のbutton/同期handler/history閉鎖、autosave503後も現在値を保持して明示破棄確認、regen202応答保留中のfieldset無効・復元button.clickでも復元POST0を確認。
- quota1の別D1でcheckpoint-quota-2026-10-17T14-38-16.628Zが成功。初回/regenの実429各2回、全入力・同Draft/URL保持、明示retryだけ、二重clickでも1POST。成功受付1件/拒否POST4件。429前後の全10表が完全一致、Provider1→1、予約/credit不変。stage-o-quota-audit.json。stop/dispose/exit0。
- 同じ通常D1の実HTTPで直近20版、復元で版増加なし、409、別本人/別園/非所属/401、共有visibility/失効、Run/Draft冪等性、非完了結果を確認。stage-o-d1-audit.jsonの実件数はProvider17/Run17、succeeded9/failed6/running2、settled15/reconciliation_pending2、AIresult9/Draft8/Version23/Snapshot3(active2/revoked1)。後段認可失敗はUIで未確認だがサーバー成功した1件を含むため、全非完了表示をサーバー未完了と同一視しない。原AIとsnapshot不変、版2〜21の20件、本人/園と利用量の予約合計を照合。正常stop/dispose/exit0。

検査補助の初回試行2件は失敗のまま保持。初回submitting中はmanual欄が一時非表示になるため、待機中の全DOM一致という補助期待を訂正し、拒否後の全値完全一致は維持。PUT503は共有client契約でunknownなので、表示期待を「保存結果を確認できません。再読込して確認してください。」へ訂正。製品は変更せず独立出力の訂正helper SHA256 d40cccd2f990c61b7c6845df94b551fbbb2b148e473ca60f9cb300dcf56c8e55で再実行し、同じ内容をtracked helperへ反映した。旧失敗は成功へ読み替えない。

通常録画は23.24秒、SHA256 0d070fc8a0c6d3da58588a84071ef8e10fa603b576c7e7229aaabef812252697。main Run9fbe42e1-cf2f-4254-a3f3-4ed4c3ab6ffa、Draft51f81526-36ba-44ae-b783-edb0aa2e9d87、Snapshote3a118d4-e8eb-4a27-bcae-3f125c532c41。stage-o-playback.jsonとstage-o-extra-playback.jsonで全6本を実再生し、currentTime>1.2/readyState4/errornull/1280x800を確認。GUI添付は親担当で未確認。全verify/新CIは次段階。production runnable:false/実Provider未使用を維持する。
