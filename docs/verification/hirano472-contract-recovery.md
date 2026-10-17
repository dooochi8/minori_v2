# HIRANO-472: 操作状態と受付済みRunの再観察

## 対象と原因

固定379cac6で、復元の実HTTP200を保留中もconsumerへready/dirty:false/復元前の値が通知されることを確認した。共通editorの操作ロックが通知されず、固有画面が再生成・履歴移動を安全に止められなかった。

認可確認済みの受付POST202後、新Runの最初のGETを失敗させると、hookは理由だけのerrorになった。同じD1には新Runの成功結果が存在しても、consumerへ受付情報を返さず、GET観察を再開する操作もなかった。生成を再実行する回復はProvider・予約・消費の重複につながるため採用しない。

編集値の正本はeditor、受付・URL選択・pollは生成hook、認可・外部応答検査は既存clientが所有する。機能固有の保持判断はconsumerが行う。この責務は変更しない。

## 呼出元の契約

操作通知はReact stateだけでなく、同じ通知内でrefへ保持する。`dirty`は保存値との差であり、操作可能性や引継ぎ不要を意味しない。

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
  const current = latest.current;
  if (current?.kind !== "ready" || current.target !== target ||
      current.operation !== null) return;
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

- `TextEditorOperation`はautosave/save/restore/share/copy/revoke。readyに`operation: TextEditorOperation | null`を追加する。loading/unavailableでは操作可能な値を渡さない。
- 最初のawait前に、ロック取得と同じ同期区間で操作中snapshotを通知する。処理中の入力通知にも現在のoperationを載せる。
- 成功時は最新値と保存結果を確定し、操作終了と最新値を同じsnapshotで通知する。復元前の値に一瞬idleを通知しない。
- 致命的な保存・復元・認可エラーはunavailableを通知し、finallyでreadyへ戻さない。画面内の未保存値の保持とは別に扱う。
- Clipboard拒否・非対応だけは非致命的な通知とし、現在値・dirtyを保ったready/idleへ戻す。認可待ち中の追加入力をコピー直前に読む既存の動作を維持する。
- 同じtargetの再読込でも新しいeditor sessionとする。旧session/操作の完了・finally・取消通知を新sessionへ反映しない。consumerは通知targetを現在targetと照合する。
- consumerはUIのdisabledとクリック時の同期ref検査を併用し、全operation中の再生成・旧Run切替を止める。共通editor内では従来どおり、copyやautosave中の追加入力を許可する。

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
