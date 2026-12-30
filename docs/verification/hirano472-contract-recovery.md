# HIRANO-472: 操作状態と受付済みRunの再観察

## 対象と原因

固定379cac6で、復元の実HTTP200を保留中もconsumerへready/dirty:false/復元前の値が通知されることを確認した。共通editorの操作ロックが通知されず、固有画面が再生成・履歴移動を安全に止められなかった。

認可確認済みの受付POST202後、新Runの最初のGETを失敗させると、hookは理由だけのerrorになった。同じD1には新Runの成功結果が存在しても、consumerへ受付情報を返さず、GET観察を再開する操作もなかった。生成を再実行する回復はProvider・予約・消費の重複につながるため採用しない。

編集値の正本はeditor、受付・URL選択・pollは生成hook、認可・外部応答検査は既存clientが所有する。機能固有の保持判断はconsumerが行う。この責務は変更しない。

## 呼出元の契約

操作通知はReact stateだけでなく、同じ通知内でrefへ保持する。未保存の印（`textEditorUnsaved`）は、保存値との差があるか、再読込の前の編集が残っていることを示し、操作可能性や引継ぎ不要を意味しない。保存値との差だけを見るときは `textEditorUnsavedExceptEditBeforeReload` を使う。

```tsx
const latest = useRef<TextEditorState<"mail"> | null>(null);
const liveTarget = useRef(target);
liveTarget.current = target;

<PersistentTextEditor
  target={target}
  onChange={next => {
    if (next.target !== liveTarget.current) return;
    latest.current = next;
    setEditorState(next);
  }}
/>

async function regenerateKeepingCurrent() {
  const current = replaceableTextEditor(latest.current, target);
  if (current === null) return;
  const value = current.value;
  await generation.regenerate(input, {
    onAccepted(receipt) {
      // URL変更より前に呼ばれる。本文はconsumerが明示的に保持する。
      handoff.current = {receipt, value};
    },
  });
}
```

初回生成も同じ`onAccepted`で、生成前フォームの手動値を保持できる。`submit/regenerate`は明示的な`TextSubmissionResult`を返す。acceptedだけが`TextRunReceipt`を持ち、unknown/rejected/supersededにreceiptを推定しない。Promiseの完了後に代入する順序だけに依存せず、引継ぎを確定する処理には`onAccepted`を使う。

```tsx
const state = generation.state;
const run = state.kind === "ready" ? state.run : null;
const kept = handoff.current;
const initialDraft = target && run?.status === "succeeded" &&
  state.kind === "ready" && kept?.receipt.target === state.target &&
  run.result?.reference === target.artifactId
    ? {target, value: kept.value}
    : undefined;

{state.kind === "observation_failed" &&
  <button onClick={() => generation.retryObservation()}>実行結果を再確認</button>}
```

例の`input`、成功したtext結果の判定、`target`、保持判断は各機能の責務である。`initialDraft`は既存の新規Draftだけのseed契約へ渡す。既存Draftは保存値を優先する。本人・園・機能変更や無関係なRun選択でconsumerの保持判断も破棄する。

## 公開型と通知順序

- `TextEditorOperation`はautosave/save/restore/share/copy/revoke。readyに操作の印を追加し、`textEditorOperating`か`replaceableTextEditor`で求める（HIRANO-903）。loading/unavailableでは操作可能な値を渡さない。
- 最初のawait前に、ロック取得と同じ同期区間で操作中snapshotを通知する。処理中の入力通知にも現在のoperationを載せる。
- 成功時は最新値と保存結果を確定し、操作終了と最新値を同じsnapshotで通知する。復元前の値に一瞬idleを通知しない。
- 致命的な保存・復元・認可エラーはunavailableを通知し、finallyでreadyへ戻さない。画面内の未保存値の保持とは別に扱う。
- Clipboard拒否・非対応だけは非致命的な通知とし、現在値・dirtyを保ったready/idleへ戻す。認可待ち中の追加入力をコピー直前に読む既存の動作を維持する。
- 同じtargetの再読込でも新しいeditor sessionとする。旧session/操作の完了・finally・取消通知を新sessionへ反映しない。consumerは通知targetを現在targetと照合する。
- consumerはUIのdisabledとクリック時の同期ref検査を併用し、全operation中の再生成・旧Run切替を止める。再読込の前の編集が残っている間も再生成を止める（HIRANO-903）。共通editor内では従来どおり、copyやautosave中の追加入力を許可する。

`TextRunTarget<F>`はclient、runId、選択activationを持つ内部生成の参照。`TextRunReceipt<F>`はそのtargetとparentRunIdを持つ。scope値を別に重複保持せずclientの本人・園・機能を使う。receiptは認可を省略する権限ではない。

- 受付の前後認可、ID/parent応答検査と現行選択の確認が済んだ時だけreceiptを発行する。
- 受付直後の予定URL遷移だけが同じtargetを引き継ぐ。ready/observation_failedのtargetとreceipt.targetの参照一致が、その受付への束縛条件となる。
- Run A→B→Aでは新activation。clientが同じでもrunIdだけの一致で古い保持判断を復活させない。artifactId等の無関係なquery更新では選択を作り直さない。
- URLから開いた既知Runにも観察targetを作るが、受付receiptは作らない。
- 既知Runの一時的なunavailableだけをobservation_failedとする。unauthorized/forbidden/not_found/invalidはerrorで閉じる。
- `retryObservation()`はIDを受け取らず、現在の失敗targetだけを同期ロックして既存client.runと500ms pollを再開する。旧controller/timer/観察epochを失効させ、同Runの旧遅延200も捨てる。
- retryは受付POST、予約、Provider、消費を増やさない。consumer側に独自pollやRun storeを追加しない。
- 受付unknownではpending keyを維持し、自動再送・receipt推定・観察retryによる受付確定を行わない。
- 確認済み受付とcallback・端末掃除は別境界。callback例外やpending key削除失敗を受付unknownへ格下げしない。メモリの確認済みRunはGET観察でき、残存pending keyは新POSTを止める。reload後に確認済み証拠が失われた場合は保守的にunknownとする。

## 設計比較と採用

Sol6.1/highの独立2候補と同モデルのcross-judgeで比較した。同モデルのためプロバイダーの多様性はない。全担当の実turn_contextを親が照合した。内部適用推論深度やOS強制read-onlyは保証しない。

snapshot＋receiptの案を土台に、選択activationによる同一受付への束縛、成功時の最新値＋idleの一括通知、受付確認とローカル後処理の分離を採用した。URLをhookが更新するため、Promise結果だけでは引継ぎ確定の順序保証が足りず、同期onAcceptedを追加した。

代替の共通workflow controllerは生成前後の編集と保持判断の所有者を移す変更が大きい。命令的readStable/ticket案はref寿命とURL由来ticketの再構成をconsumerへ増やすか、既存hookへの薄い転送になる。いずれも今回の欠落を埋める最小契約として不採用とした。

consumerに同期ref、明示保持判断、receiptと成功Runの照合を残す代わりに、機能固有の業務判断を共有層へ移さない。seedはDraft初期保存完了前までメモリ上だけであり、同時期のreload耐久性は今回も保証しない。

## 検証と実装照合

379の実ブラウザredと、操作snapshotの単体回帰redを保持する。修正版では復元200保留中の再生成拒否、失敗/取消/同target再読込/対象切替、copy中入力/Clipboard失敗後保存を確認する。

初回・再生成それぞれで、受付receipt→最初のGET失敗→GETのみ再観察→同Runの成功結果→Draft seed→reload保存値一致を実ブラウザと同じD1で照合する。再観察前後のPOST/Provider/予約/creditを比較する。unknown、別本人・園、A→B→A、旧遅延200、不正応答、端末掃除失敗の拒否境界も検査する。

実装は共通editor/model/hooksと既存clientの受付境界に閉じ、API/DB/Providerおよびconsumer固有sourceは変更しない。受付clientは202以外の成功ステータスもunknownとして閉じる。POST前のpending key保存失敗は未送信のロックを解除し、容量等の回復後に明示操作で再試行できる。必要な逸脱はこの設計と共通契約へ反映してからconsumer用の固定checkpointを発行する。結果原本、固定head、実動作ID、検査・CI・独立レビュー・連続動画は担当IssueとPRへ記録し、未取得を成功扱いしない。

## 利用枠超過による確定未受付（追加C）

受付POSTだけに `TextAcceptanceRejectedError.reason = "quota_exceeded"` を追加する。一般の `TextClientError.code` は変更しない。正本の受付routerが返すHTTP429と、二キーだけの `{code:"QUOTA_EXCEEDED",message:"利用枠を超えています。"}` の完全一致、bounded読取、後段認可がすべて成功した場合に限る。未知429・不正/過大本文はunknownとし、pending keyを残す。401/403、本人・園の変化、取消済みsignal、無関係なPOSTは確定quota拒否にならない。

```ts
type TextQuotaRejection = {
  readonly kind: "quota_rejected";
  readonly reason: "quota_exceeded";
  readonly retry: "explicit" | "storage_blocked";
};
type TextSubmissionNotice = {readonly kind:"submitting"} | TextQuotaRejection;
```

`TextSubmissionResult` に `TextQuotaRejection` を追加する。idleは `submission?:TextQuotaRejection`、readyは `submission?:TextSubmissionNotice` を持つ。再生成の受付中から同じready target/runを保持するため、既存Draftとeditorを取り外さない。送信中はbusy=trueとなり、同期sending lockでも二重POSTを止める。

初回sendは現行selectionのidle、再生成は現行selectionの終端readyかつoutcome確認済みに限定する。通常error/invalid/認可失敗から公開メソッドを直接呼んでも受付を再開しない。正規quota拒否だけはキー削除成功後にidle/同じreadyへ戻り、`retry:explicit` とする。人が通常submit/regenerateを再度操作した場合だけ、新しい受付キーでPOSTする。削除失敗は値・Runを保持したまま `retry:storage_blocked` とし、pending/sending lockとbusyを維持する。自動POSTは行わない。

```tsx
const result = await generation.regenerate(input, {onAccepted});
if (result.kind === "quota_rejected") {
  // 固定のローカル案内を表示し、手動値と現在のDraftを保持する。
  // result.retry === "explicit" のときだけ通常の明示再送を許可する。
}
const quota = generation.state.kind === "idle" || generation.state.kind === "ready"
  ? generation.state.submission : undefined;
```

quotaには新Runがないため、receipt生成・onAccepted・plannedTransition・URL更新・新しい観察を行わない。`retryObservation()` は既存RunのGET再観察専用のまま。未知の受付や認可失敗をquotaとして復帰させない。

POST前のsetItem失敗は別に扱う。POST未実行のままメモリのpending/sending/requestを解除し、idle/同じreadyを保持して `rejected/storage_unavailable` を返す。consumerは戻り値で保存失敗を案内し、端末保存の復旧後に通常の明示retryを許可する。

独立2設計とcross-judgeでBの結果/状態共用型を採用した。汎用error codeへ追加する案はDraft系へ受付固有の意味が漏れるため不採用。Runと受付を独立storeへ分ける案は移行が広いため不採用とした。正本文言まで厳密照合するため、APIの文言変更時はこの判定と検査を同時更新する。

使い捨てhelperは `--quota-limit=1` でfeatureごとの実利用枠を使い切れる。これはサーバー起動時のローカル設定であり、HTTPによるquota解除やDB書換の制御は追加しない。stdin `evidence` は進行中dispatchを待ってD1をSELECTする。`stop` は同じ証拠取得後にサーバー/Miniflareを破棄してexit0となる。実API429の前後でRun/result/Provider/予約/credit/usage行を比較する。単なるブラウザ注入429と実APIの枯渇を区別して記録する。


## 受付不明の再確認と元の引継ぎ（追加D）

`submit/regenerate(input, {onAccepted})` の受付が不明になった場合、同じタブの `confirmUnknown()` は元の `onAccepted` を使う。明示的に渡した確認用callbackはその試行だけ元callbackを置き換え、両方を呼ばない。確認が再びunknownになっても元callbackは上書きせず、次の引数なし確認では元callbackへ戻る。202確定時だけ一度呼び、消費したpendingを再利用しない。consumerはunknown中も引継ぎ判断とAttemptを保持し、callback内で現在の対象との一致を確認する責務を持つ。共有fixtureの修正だけで各本番consumerの接続完了とはしない。

pendingはメモリ内に、受付キー、JSON化した本文、親Run、元selection、元ready、元callbackを持つ。本文はキー保存・POST前にJSON化と復元後のobject検査を行い、失敗は `rejected/invalid` として未送信にする。初回と確認はこの固定JSONから毎回復元した値を既存client.submitへ渡す。元inputの後続変更やtoJSONの再評価で同一キーの本文を変えない。sessionStorageへ置くのは従来どおりscope別のキーだけで、本文やcallbackを保存しない。

再生成の確認中も元readyのtarget/runを保持し、正規HTTP429では同じtargetのreadyへquota通知を付けて戻す。キー削除失敗時は `storage_blocked` を維持する。本人・園・機能・Run選択の変更では旧pendingの本文・callback・readyを破棄し、残存キーだけでdiscard操作へ閉じる。旧requestをabortし、旧応答からcallbackを適用しない。認可・応答scope・CAS・GETのみの再観察に関する既存client契約は変更しない。

採用sketchからの契約上の逸脱はない。新しいwire APIは作らず、privateな固定JSONを既存submitへ戻す。単純な擬似Reactモデルのunit追加は行わず、修正前d389f188の実HTTP/browserで確認した「manual値がAI原文へ置換」「quota確認後readyではなくidle」を測るhelperを `tests/helpers/hirano472-recovery-carry.mjs` と `tests/helpers/hirano472-recovery-quota.mjs` に置く。両方とも親のrunnerから `{page, note}` を渡して呼ぶ。carryは通常枠、quotaは実APIの `--quota-limit=1` の独立した使い捨てfixtureを使う。ブラウザ・実Provider・全verify・CIの合否はこの文書だけでは確定せず、実行証拠を担当Issue/PRへ記録する。


保存後の認可確認が通信喪失して `TextClientError("unavailable", true)` となった場合も、editorは保存結果不明の案内と既存stashへ接続し、待機中の追加入力を再読込後に比較・明示適用できるよう保持する。401/403/404やinvalidへは広げず、API clientの認可・CASは変更しない。stash（コードの `editBeforeReload`）が残っている間は、再読込の途中も含めて画面を移るときに確認を出し、適用して保存されるか、破棄するか、同じ本文が保存されたら出さない。stashは同じeditor targetのメモリ内だけであり、ページ自体のreload・終了やtarget変更を越える耐久性、離脱時の最善努力保存の完了を保証しない。`tests/helpers/hirano472-recovery-postauth.mjs` は実PUT200の後段get-session実200応答だけを失わせ、保存済みBと追加入力Cを区別して再読込・stash適用を確認する。


## 受付確認中の無関係なquery更新（追加E）

修正前 `bc5fd97745de4dfa7afae22b5a9227b2c8eb5502` の共通fixtureで、受付不明の確認前または確認POST待機中に無関係なqueryを更新すると、受付後の遷移でqueryが失われた。3機能の初回生成・再生成と2つの更新時点を組み合わせた12ケースで再現した。同じキー・本文・親Run、元callbackによる空欄・空白の引継ぎ、GETのみの再観察は同じ試験で維持されていた。

無関係なquery更新ではselectionとpendingを維持する。React Router 7.18.4のsearch params setterは生成時のqueryを保持するため、古いsetterへの関数型更新だけでは最新queryを使えない。共有hookはprivateな `latestSetParams` refを `useLayoutEffect([setParams])` で更新し、受付確定後の遷移直前に読む。元callback、既存の選択・session検査、callbackからURL遷移、Promise完了への順序は維持する。公開APIとclient、consumerは変更しない。

`tests/helpers/hirano472-recovery-query.mjs` は既存runnerから `{page, note}` を渡して呼ぶ。共通fixtureの **表示queryをRouterで更新** は実際の `setParams` を呼び、本人・園・機能・runId・artifactIdを変更せず、表示用queryだけを更新する。各ケースでqueryの追加・変更・削除と同じキーの複数値を照合する。確認中ケースは実APIの202と本文を取得して応答を保留し、Routerの更新が描画へ反映された後に応答を解放する。二重確認でも確認POSTは1回で、同じキー・本文・Run・親Runを使うこと、元callbackのtarget参照一致と手動値の引継ぎ、受付後のGET喪失から追加POSTなしで復旧することも確認する。query差分は全12ケースを記録してからまとめて失敗させる。

保証するqueryは遷移時点で最新のコミット済みqueryまでとする。未コミットの描画やhook全体の並行描画安全性は保証しない。callbackが同期的にunmountする条件は現行consumerで未観測であり、この修正の保証へ追加しない。通常画面のquery操作UIは未観測で、共通fixtureの12ケースを通常3画面の検証完了とは扱わない。通常consumerの条件付きquery再現、修正後のブラウザ結果、全verify、独立レビュー、CIは各実行証拠で確認する。
