# HIRANO-473 通常メール画面の受付不明復旧

2026-10-18〜19 JST。通常 `/ai/mail` のconsumer接続。実Provider・実費・公開・deploy・実業務データ・メール送信は対象外。

## 固定契約と所有境界

- 基準main `17e8a17a021d08a527d5086ec4854253194e68f7`。
- 明示許可されたPR125 head `bc5fd97745de4dfa7afae22b5a9227b2c8eb5502` を通常merge。統合checkpoint `c734a419634ad69946b5f25dd77bede6a537385f`。
- merge両親は準備版 `fc4573fc450a495c0e62d93f39ce1c709f7b115a` と許可head。merge差分は上流binary差分と完全一致、共有12blobも一致、他consumerはmainと同一。PR124や中間版を別途取り込まない。
- 共有hook/editor/API/schema/migration/fixtureと他consumerは変更しない。メール専有10パスの必要なものだけ変更する。
- 上流の共通画面検証は契約の限定受領であり、通常consumerの動作証拠には代用しない。

## 設計判断

architectの独立2案とcrossjudgeをSol/high・読取限定で実行。Aは送信開始時の本文snapshot、Bは既存refを正本にし出所と引継ぎ意図だけ固定する案。Bを採用した。送信時snapshotは同期先と古い値を増やし、既存の受付時最新値方針を変えるため採用しない。

attemptはowner client、元editor target（manualはnull）、親Run、元query、引継ぎ意図を開始前に固定する。元onAcceptedを引数なしconfirmUnknownで再利用し、同attempt/client/parentと一致したreceiptだけを受付時の最新値へ束縛する。unknown反復でattemptを消さない。本文の永続化、独自key・再送・pollは追加しない。

元editorは送信前から同artifactをpinし、unknown・確認・既知受付後の取得中も同じtargetを保つ。新completedだけで切り替える。正規quotaは共有hookが返す元readyをそのまま使う。操作ロックは同期refで連打を拒否し、navigationは同path・元queryを保持したreceiptのRun/園への予定遷移だけ例外として通す。

| Before | After | Why |
| --- | --- | --- |
| unknownは説明のみ | 同タブは同内容確認、本文喪失後は警告付き解除 | 利用可能な共有能力だけを出す |
| unknownでattempt破棄 | 元の出所・意図・callbackを維持 | 引継ぎを失わない |
| 再生成unknownで親editorをunmount | 同targetを維持しbusy中は編集禁止 | quota復帰で元Draft/sessionを保持 |
| manualは送信中に消える | 表示を保ち操作は無効 | 保持状態を確認できる |

既存stylesを再利用し、新アニメーションは追加しない。実装writerは担当root一人。bug-fix playbookの別writer起動は親の同時writer境界と単一所有を維持するため置換し、設計と最終2レビューを独立させる。

## REDと検証記録

変更前c734a41のbuild成功後、通常画面・非先頭園・合成手動値で実202を受け取ってからブラウザ応答のみ喪失させた。受付確認ボタン0のassertでexit1、lossCaptured=true。DOM不在を本文消失と誤認しないよう、旧補助のmanual欄必須読取をmount観測へ修正した。これは再現器の修正であり、復旧合格の証拠ではない。

共有契約を与えたSSRでも、同内容確認の操作1を期待し実0でREDを確認した。SSRは通常ブラウザ・HTTP・D1の代替にしない。変更前fixtureはstdin非保持の起動だったため正常D1停止の証拠を取得できず、baselineのD1一致は未確認。後段はttyと専用ログで採取する。

最終製品版の結果は下記「最終確認」に記す。旧PR122の動画・932件verifyは新復旧の合格根拠にしない。CIはPRの最終headで別途取得し、ローカル実動作と区別する。

## 要件とTest ID

- REQ-API-01 / REQ-COST-03、T-IDEM-01 / T-COST-02: AR01〜06で同一受付・Run・Provider・creditとGET-onlyを照合する。
- REQ-ORG-02 / REQ-CONTENT-01、T-TENANT-01 / T-HISTORY-01: AR07〜08で本人・園・Sessionと旧応答の失効を照合する。
- REQ-CONTENT-02、T-DRAFT-01: AR01〜02・09〜11で手動編集引継ぎ・型保持・原AI不変・409・20版を照合する。
- REQ-CONTENT-03、T-SHARE-01: AR12で固定snapshotと非公開材料の除外を照合する。
- REQ-APP-04、T-SAFE-01: メール送信経路を増やさない。mail固有T-FEAT-01は件名・本文の別編集/コピーと既存fixtureを維持する。

## 受入対応表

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


## 再現と証拠取得

Node24でbuild後、共有の既存previewを`--common-ui`なし・専用loopback port・`--dump-evidence --control-stdin`で起動する。TTYを保持し、evidence/stopを自分のhandleへ渡して同D1 JSONLと正常disposeを記録する。既存合成ユーザーを使用する。

SSR補助は`--head <固定HEAD> --output <専用出力>`。ブラウザ応答喪失は`--browser-loss --origin <loopback-origin> --playwright <既存module> --executable <既存headless-shell>`。補助のloss/D1 modeは初回喪失記録だけであり、確認後の成功は別の通常画面シナリオで検証する。全HTTP/key/body/Run/Draft/revision/Version/snapshotと同D1/Provider/creditを照合する。

動画・実行ログはGitへ入れない。最終headの全verify、独立2レビュー、CI、PR/Linear読戻しを揃える。新PRのmain mergeは許可されていない。

## 独立レビュー修正

固定c227f02を同一入力の独立Sol/high 2本で読み取りレビューし、mediumを各1件検出した。URL queryの正規化差・Routerのhash解除による予定遷移拒否と、生成成功後に元手動画面/親Runへ戻ると旧attemptが次生成を止める問題。現行判定を切り出した振舞いテストで2件ともREDを確認し、queryの同方式正規化と結果target到達後のattempt寿命を修正した。handoff5件GREEN。修正版76f8995を両者が独立に再レビューし、追加指摘なし。通常ブラウザの結果は下記に記す。

c227f02の通常画面再生では初回2回の実202喪失から同key/bodyの3POSTで復旧し、手動値引継ぎと非先頭園reloadまで観測した。コピーの非同期完了を待たない検査器のassertで停止したため、全経路合格とはしない。検査器を操作完了待ちへ修正し、最終固定版で再実行する。


## 最終確認（2026-10-19 JST）

実製品の固定版は `76f8995d6137d0c608d05fc0bc2791e42fe7b92a`。この後の文書更新は製品・検査コードを変えない。初期のc227f02全verifyは修正に伴い中断し、成功に数えない。

- `pnpm verify` exit 0。lint・workspace境界・型検査・通常565/API364/DB16の計945テストとweb/workerのdry-run buildが合格。公開は実行していない。
- SSR補助を固定76f8995で再実行しexit 0。同タブunknownの明示確認1、本文喪失後の警告付き解除1、既知Run精算不明の受付操作0、観測失敗のGET再確認1、処理中disabledを照合。
- 独立Sol/high 2本が修正前mediumを各1件検出し、2件の振舞いテストでRED→GREEN。修正後全差分の再レビューで追加指摘なし。モデル・要求推論量は全設計/review turnのランタイム記録と一致。内部の推論深度やOS強制read-onlyを観測したとは扱わない。

| 受入 | 通常画面で確認した結果 |
| --- | --- |
| AR01〜02 | 初回生成・再生成それぞれ実202応答を2回失い、各3POSTが同key/body/pathで同Runへ復旧。手動件名/本文を完全引継ぎ。再生成中の親DOM/sessionを保持 |
| AR03 | 確認連打でPOST増加は1。確認中の生成・コピー・manual編集・園切替・離脱破棄を禁止。stay後に同seedで復旧 |
| AR04 | reload後は元園を選び直し、同内容確認を出さず警告付き解除だけ。解除の新規POSTは0。runIdなしreloadで既定園へ戻る既存仕様を受付復旧と混同しない |
| AR05 | 実GET200を受領後に応答だけ失い、同Runの再確認がGETのみ。POST増加0 |
| AR06 | fixture-unknownの既知Runは精算不明のまま。受付確認/解除を出さない。合成Provider費用の保留を完成や精算成功へ読み替えない |
| AR07〜08 | 実成功HTTP200をholdし園A→B→A、別の合成本人へのsign-in、Cookie喪失後の実protected API401で失効を検証。旧200解放後も旧編集値/seedを採用しない。園切替後の機能切替でも旧本文なし。失効後はログイン入口を表示 |
| AR09 | 実並行PUTが先に保存される409で編集をstash保持し、再読込後の明示反映で復旧。実PUT200後の応答喪失はGETで保存値を照合、UI再読込後も同値、PUT再送0 |
| AR10〜11 | 空欄・全角/末尾空白・実改行・Unicodeを保存/reloadで完全一致。明示保存21回で直近20版、復元でも版数不変。原AI表示とHTTP/D1の内容は不変 |
| AR12 | snapshotは件名/本文だけで固定、後のDraft変更を反映しない。原メール/返信要点/Promptなし。別園の合成職員からのGETは園指定2通りとも404 |
| 追加回帰 | 成功後manual/親Runに戻って次の生成が可能。queryの空白、hash、両方の3ケースで初回/復旧再生成が予定URLへ遷移。390px幅で横はみ出しなし |

最終の専用D1記録は初回と再生成の計2Run、合成Provider2回、credit2、held user credit 0。Draft2・Version3・snapshot1で一致。各Runを明示GETして原AI本文のbytesを同D1と照合し、両方のSHA-256は `d8e0798a7556207b7abff3214fd88ab567d584bb9d08b35e6667508913b27003`。fixtureは正常dump/dispose/exit 0。失敗attemptも含む総合D1は29Run/合成Provider29回で全key/bodyを照合し、completed28・credit28。意図した精算不明1件はuser credit保留0・合成Provider費用100 micros保留のままであり、全件精算済みとはしない。quota1の別D1では実429の応答喪失→同key確認→次の明示retryだけ新keyとなり、親editor/sessionを維持。Run1/Provider1/credit1/held0、追加生成なしを照合。

最終連続動画はVP8・1280×900・56.56秒。全フレームdecodeと間引きcontact sheetの目視を実施した。GUIでの全時間再生やPRへの動画添付はこの担当では実施していない。動画はGitへ追加しない。

### 検証器の失敗と欠測

検証の失敗を破棄せず、失敗したattemptもD1のkey照合対象へ残す。scope切替は旧DOMが残る瞬間を読んだため、園valueと空欄のremount完了待ちへ修正。ログイン/本人表示の待機は画面に存在するリンク/本人欄へ修正。URL材料入力は同値fillで確認phaseを変えなかったため、一度空にして実際の入力変更を発生させた。負荷下のDraft読込timeoutは検査待機を延長して再実行した。

先の動画候補では全画面操作は成功したがHTTP本文採取が終了と競合し再生成GET本文が欠測した。完全照合の根拠にはせず、本文採取完了待ちと明示GET読戻しを加えた別D1の最終記録で置き換えた。D1のsnapshot列はtext、HTTP DTOはcontentであるため、照合器の列参照を修正した。製品コードの追加修正はない。

### 証拠と残る境界

詳細なbrowser HTTP/操作/動画/スクリーンショット、fixture JSONL、D1照合結果、verifyログ、独立レビューとランタイム照合、再実行script、SHA-256 manifestは専用worktreeの無視対象 `tmp/hirano473-evidence/acceptance-recovery-final/` に保全する。PR125依存の共有12パスは許可bc5と同blob、その他consumerは基準mainと同一であることを再照合する。自前の差分はメール専有7パス。base mainのPR全体は未merge依存12パスを含む19パスであり、mail7パスだけとは扱わない。

実Provider、実費、実業務データ、公開、runnable/deploy、メール送信、main mergeは未実施。合成Provider費用記録は実費の証拠にしない。PRとCIの最終headを読戻し、担当IssueはIn Reviewへ記録する。これらの外部操作結果は最終handoff証拠へ保存し、Doneへ進めない。

## 共有query修正版の統合と再受入（2026-10-19 JST）

上記の旧製品版の結果と区別し、共有契約追加Eを通常メールで再検証した。固定上流は `98d9879641e3957b7be4ba949423514732985239`。通常mergeのcheckpointは `023ff9f0cd4220a5c58cbdfc8adb2f5c34f26988`、両親は `b0946782041024d8fb280c0c31af1a86791274c4` と固定上流。mergeの4パス差分は上流差分とbytes一致し、共有13blobは固定上流と一致。他consumerは変更していない。PR全体は共有13パスとメール専有7パスの計20パスとなる。

固定checkpointでは、通常メールの初回/再生成 × 確認前/実202確認POST保留中の4条件すべてが失敗した。確認前は開始時queryとの完全一致が受付後の予定遷移を拒み、確認中は無関係query更新自体をガードが止めた。REDの6 Run・10 POSTと正常DB停止も保全し、失敗を成功へ読み替えない。

最終製品版は `b352e1a8462d9d56b46a92fe40101ea36bc90d77`。新しい製品修正はメール専有のeditor-handoffとnavigation-guardの2ファイルだけ。開始queryはRun/園/sourceRunIdの値列照合に使い、予定URLは現在のcommitted queryから導出する。確認中・未保存中はpathnameまたは保護キー値列の変更だけを止め、表示queryを許す。元attempt/client/parentのreceipt検査と元callback/manual seedは変更していない。

architectの独立2案と比較レビューで、現在locationから導出する案を採用した。attemptにcommitted queryを複製する案は、Routerとの同期と失効責務を増やすため不採用。新state/ref/effectは追加していない。回帰はRED→GREEN、handoff7件。保護キーの欠落・空値・重複・順序変更、別path、旧query巻戻し、同時query改変、非空hash、旧owner、receiptなしを拒否する。

### 追加受入AR13と通常画面の結果

AR13は、本人・園・mail機能・Run選択・attemptを維持したまま、無関係queryを追加・変更・削除・複数値更新する条件とする。製品のquery操作UIは未観測。標準Routerへの試験用注入でcommitし、動画にも「試験用Router注入（製品のquery操作UIではありません）」を表示した。新query UIを製品へ追加した証拠や、製品UIからのquery操作成功とは扱わない。

| 検査 | 最終製品版の観測 |
| --- | --- |
| AR13の4条件 | 初回/再生成それぞれで確認前・実202確認POST保留中にqueryをcommit。受付後も最新query・元手動値・同Run/親Runを保持。表示値の追加/変更/削除/tag複数値を完全照合 |
| 明示確認とGET-only | 確認の連打で同key/bodyのPOST増加1。confirmed202後の実GET200応答を失い、再確認はGETのみ。query専用DBは親2件込み6 Run/Provider6/credit6/Draft6、10 POST。原AIの明示GETとDB本文hashが一致 |
| 確認中・保存中のガード | Run/園/sourceRunIdの追加・空値・変更を止め、離脱破棄はdisabled。表示queryはcommit。実PUT200を保留した間に続けた入力と同editor/sessionを保持し、解放後に最新値を保存 |
| 所有権・旧応答 | 実成功HTTP200をholdして園A→B→A、別の合成本人へのsign-in、Cookie喪失後の実protected API401を再検証。旧200を解放しても旧値/seedを採用しない。機能切替は園切替後に実施した範囲であり、機能切替そのものの間に旧200をholdした証拠ではない |
| 保存と戻り | 実409でstash→再読込→明示反映、実PUT200応答喪失をGET照合しPUT再送0、明示保存21回で直近20版。空欄/空白/実改行/Unicode、manual/親Runへの戻り後の次生成を再検証。一般7シナリオは11 Run/Provider11/credit11、全key/bodyが同DBと一致 |
| quota | quota1の別DBで実429応答喪失→同key確認。次の明示retryだけ新key・同parent。親editor/sessionを保持し、追加Runなし。Run1/Provider1/credit1/Draft1、held0 |
| 新しい連続動画 | 入力確認→受付応答喪失→同内容確認/query更新→GET-only→Mock結果→編集→明示保存→reload→復元→個別コピー/固定共有→復旧再生成を完走。同DBで2 Run/Provider2/credit2・Draft2・Version3・snapshot1。390px幅の横はみ出しなし |

4つのGREEN用DB、計20 Runの要求を受付routerと同じ方式で正規化し、SHA-256をDBのpayload_fingerprintへ照合した。全件一致。合成Provider件数とcreditは各DBでRun数と一致し、user creditと合成Provider費用の保留は0。これは実Providerや実費の証拠ではない。

新動画はVP8・1280×900・65.52秒。全フレームdecodeはexit0、間引きcontact sheetを目視した。動画SHA-256は `451ff3393c0c83c4c8430680233e320dc9c114f1cc5815223e71969460779e0a`。GUIで全時間再生したとは扱わず、PR添付はこの担当では実施しない。原AIの明示GETと同D1の本文SHA-256は各対象Runで `d8e0798a7556207b7abff3214fd88ab567d584bb9d08b35e6667508913b27003`。snapshotは件名/本文だけで固定し、後のDraft更新を反映しない。

### 最終検査・証拠再利用・残る境界

固定製品版b352e1aの `pnpm verify` はexit0。lint・workspace境界・型検査・通常567/API364/DB16の計947テスト・web/workerのdry-run buildが合格した。通常画面受入を並行して進めるため、API検査とは出力先の異なるweb buildを先に実行した。全verifyは新統合製品版で1本だけ。以後は本節の文書更新のみで、製品/テスト/設定のblobが同じことを照合し、同条件の証拠を再利用する。公開は行っていない。

独立Sol/high 2本を同じ固定製品版・同じ入力・別contextで実施し、両者完了後に統合した。critical/high/mediumの追加指摘なし。設計2本・比較1本・レビュー2本の全turn_contextで指定モデル/要求推論量が一致。内部の推論深度やOS強制read-onlyを観測したとは扱わない。

旧AR04のreload後解除、AR06の既知Run精算不明、AR12の別園職員による共有GET拒否は旧固定版の証拠を再利用する。今回の上流差分は最新setterと共有fixture/契約/検証補助、メール差分は遷移判定に限定され、当該受付情報保存・結果分類・共有認可の実装とDBは旧版から不変。新snapshot自体への別園GETは今回再実行していない。確認/保存中ガード・最新query・旧応答失効など今回変わる経路は上記の新実動作で確認した。

ブラウザ終了時の本文採取は完了待ちを行った。遷移により一部の付随HTTP本文が取得できなかった記録も保全し、欠測を成功へ補完しない。原AIは明示GETとD1照合、主要な受付確認は実202/GET200注入記録と要求key/body/DB fingerprintで裏付ける。

詳細は無視対象 `tmp/hirano473-evidence/query98-final/` に、RED/全GREENのHTTP・DB・動画・再実行script・独立レビュー・runtime・全検査・外部読戻しとhash manifestを保存する。旧証拠は `acceptance-recovery-final/` で区別する。実Provider・実費・実業務データ・公開・runnable/deploy・メール送信・main mergeは未実施。CIは最終PR headで別途読戻し、課金または支出上限ゲートはコード失敗やCI成功へ読み替えず、不要rerunをしない。担当IssueはIn ReviewとしDoneへ進めない。
