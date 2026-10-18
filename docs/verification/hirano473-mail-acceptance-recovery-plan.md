# HIRANO-473 通常メール画面の受付不明復旧

2026-10-18 JST。通常 `/ai/mail` のconsumer接続。実Provider・実費・公開・deploy・実業務データ・メール送信は対象外。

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

検証結果は最終版で追記する。現時点は型検査/通常画面の本接続後受入/全verify/独立2レビュー/CI未完了。旧PR122の動画・932件verifyは新復旧の合格根拠にしない。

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

固定c227f02を同一入力の独立Sol/high 2本で読み取りレビューし、mediumを各1件検出した。URL queryの正規化差・Routerのhash解除による予定遷移拒否と、生成成功後に元手動画面/親Runへ戻ると旧attemptが次生成を止める問題。現行判定を切り出した振舞いテストで2件ともREDを確認し、queryの同方式正規化と結果target到達後のattempt寿命を修正した。handoff5件GREEN。通常ブラウザの再確認と最終版の再レビューは別途行う。

c227f02の通常画面再生では初回2回の実202喪失から同key/bodyの3POSTで復旧し、手動値引継ぎと非先頭園reloadまで観測した。コピーの非同期完了を待たない検査器のassertで停止したため、全経路合格とはしない。検査器を操作完了待ちへ修正し、最終固定版で再実行する。
