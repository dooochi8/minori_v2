# オフライン下書きdomain

対象Issue：HIRANO-377

関連要件：REQ-PLAT-02、REQ-SAFE-01、REQ-ORG-02、REQ-ORG-05

関連Test ID：T-OFF-01、T-SAFE-02

## 実装した契約

`packages/features/src/offline/` に、端末永続化方式へ依存しない純粋domainを実装した。下書きは `userId` と `organizationId` を必須とし、次だけを保持できる。

- 未送信本文：`string | null`
- フォーム値：`string | number | boolean | null | string[]`
- 送信識別子：`featureId`、`clientOperationId`、元の `idempotencyKey`
- 下書き識別子、schema version、作成・更新・失効時刻

任意metadata、入れ子object、binary、Blob/File相当の値は保存形に含めない。認証Token、Cookie、password、secret、添付・写真・音声・file参照用の専用フィールド名も拒否する。さらに `createOfflineDraft`、`restoreOfflineDraft`、`updateOfflineDraft` は、信頼されたfeature設定から渡す `OfflineDraftFormContract.allowedFields` を必須とし、契約にないフォームfieldを拒否する。この契約は永続データへ保存せず、復元対象自身による許可fieldの自己申告を採用しない。

復元時はrootと送信識別子の未知propertyを拒否し、入力objectと配列をcopy・freezeする。Validation errorは固定codeと固定messageを返し、未知property名やフォームfield名をmessageへ反映しない。

これはフォームの自由記述欄へ利用者がToken文字列やBase64文字列を貼り付ける行為を完全検出する仕組みではない。専用の認証・添付構造を保存しないdomain制約と、利用者本文の内容検査は別の責務である。

`createOfflineDraft` は呼出側が `OFFLINE_DRAFT_TTL_MS`（7日）を渡すことを必須とする。省略や別の期間は受け取らない。期限は作成時に固定し、編集で延長しない。期限ちょうどを失効として扱う。復元と期限切れ消去は、保存済みの `expiresAtMs` と作成から7日の早い方で切る。古い保存行の `expiresAtMs` がそれより後でも、作成から7日以上の下書きは残さない。作成から7日未満の下書きは、保存済み期限が先でも残す。復元時は未来の作成・更新時刻、前後関係が不正な時刻、期限切れを拒否する。

collection操作は次を提供する。

- 同一 `userId × organizationId` の有効下書きだけを取得
- full scope指定による1件消去、scope単位の明示消去
- logoutとaccount切替時に旧userの全園下書きを消去
- 期限切れ消去
- 同じdraftを別user・別園・別operationへ移す更新を拒否
- 同じdraftのfeature、作成時刻、失効時刻を固定し、`updatedAtMs` の逆行を拒否
- 元のIdempotency Keyの変更と、同一scope内の別draftへの再利用を拒否

collectionは不変配列を返す純粋関数であり、複数process・複数tab・永続storage間の原子的競合制御は次のIndexedDB adapterが担当する。

## IndexedDB adapter

`@minori/features/offline` の `createIndexedDbOfflineDraftStore` は、browserのnative `IDBFactory` を注入して利用する。testでは公式配布の `fake-indexeddb@6.2.5` を固定したtest-only依存として同じ公開interfaceを検証する。

adapterは下書き行とuser別の失効世代を別object storeに置き、次を提供する。

- 保存、再読込、full scope指定の1件削除、scope削除、期限切れ削除
- feature IDと信頼済み`allowedFields`を呼出側から毎回受け取る復元
- 保存時の`expectedUpdatedAtMs`による別tab更新のcompare-and-swap
- `captureWriteGuard(userId)`で取得した世代と、保存transaction内の現在世代の照合
- logout／account switch時の旧user全園削除と、同じtransaction内での世代更新
- 容量超過、upgrade blocked、一般保存失敗、破損行、revision競合、世代失効を固定error codeで区別

保存は、現在世代、同じdraft IDの既存revision、scope、元のIdempotency Key、同一scopeでのKey再利用を、書込と同じreadwrite transaction内で照合する。別tabのlogout／account switchと競合したtransactionは、並び順にかかわらず「保存後に削除される」か「古いwrite guardとして拒否される」のどちらかになり、旧userの下書きを復活させない。

呼出側は保存処理の開始前に`captureWriteGuard`を取得し、`save`へ必ず渡す。`save`の`writeGuard`は型でもruntimeでも必須であり、省略を許可しない。

最終的な保存・消去signatureは次のとおり。

```ts
captureWriteGuard(userId: string): Promise<OfflineDraftWriteGuard>
save(draft: OfflineDraft, {
  nowMs: number
  formContract: OfflineDraftFormContract
  expectedUpdatedAtMs: number | null
  writeGuard: OfflineDraftWriteGuard
}): Promise<void>
clearForLogout(userId: string): Promise<void>
clearForAccountSwitch(previousUserId: string): Promise<void>
```

`expectedUpdatedAtMs: null`は新規作成だけを許可する。更新は画面が読んだ元の`updatedAtMs`を渡し、新しいdraftの`updatedAtMs`は既存値より厳密に大きくなければならない。同一tick更新や別tab更新後は`write_conflict`として再読込を要求し、同値revisionで本文を黙って上書きしない。

Client接続時の順序は次を必須とする。

1. logout／account switch開始時に、そのuser向けautosaveの新規受付を停止する。
2. 既に開始済みの非同期処理は、開始前に取得したguard付きでしか保存できない状態を維持する。
3. `clearForLogout(currentUserId)`または`clearForAccountSwitch(previousUserId)`を`await`する。このtransactionが旧userの全園下書き削除と世代更新をまとめて確定する。
4. clear成功後だけ、次userの下書き復元とautosave受付を開始する。clear失敗時は次userの復元を開始せず、local cleanup失敗として再試行可能にする。server側logout処理の成否を、local下書き消去成功の代用にしない。

`OfflineDraftStoreError.code`の呼出側契約は次のとおり。

| code | 意味 | 呼出側の扱い |
|---|---|---|
| `write_invalidated` | logout／account switchで世代が変わった、guard欠落・別user | 遅延結果を破棄し、再保存しない |
| `write_conflict` | 別tab更新、既存作成、期限切れ同一ID | 最新行を再読込し、黙って上書き・TTL延長しない |
| `quota_exceeded` | browser容量超過 | 未保存を明示し、添付等を削って自動再試行しない |
| `upgrade_blocked` | 別tabがDB upgradeを阻害 | 他tabを閉じる案内と明示再試行。成功扱いしない |
| `corrupt_row` | 対象scope・featureの永続行または世代metadataが不正 | 対象下書きを復元せず、固定文言で再入力を案内する |
| `storage_unavailable` | IndexedDB未提供またはstore close済み | 端末保存不可を明示する |
| `storage_failure` | 上記以外のopen／transaction／保存失敗 | 未保存を明示し、原因詳細や本文をlogへ出さない |

復元時に期限切れ行を見つけた場合は対象feature・scopeの行だけを削除して返却しない。破損行は文字列の`draftId`を信頼せず、cursor相当のIndexedDB primary keyで同じ対象範囲の行だけをtransaction内で削除し、`corrupt_row`を返して呼出側へ黙らせない。別user・別園・別featureの行は消去しない。

DB open完了前にstoreが`close()`された場合も、後からsuccess／blocked／errorのどのeventが届いてもpending callerを残さず`storage_unavailable`でrejectする。遅れて成功したDB connectionは即座にcloseする。

フォームの配列値は、通常のdenseな`string[]`だけを受け入れる。sparse配列、独自iterator、独自property、accessor要素は、永続化前と復元時の両方で`invalid_form_value`として拒否する。

## 再送判定

`decideOfflineDraftResend` はfail-closedで次を確認する。

1. 下書きが期限内である。
2. SessionとMembershipを送信直前にserver確認したsnapshotがあり、その `checkedAtMs` が判定の `nowMs` と一致する。
3. Sessionが有効期限内かつメール確認済みで、Session userと下書きuserが一致する。
4. 現在画面で選択中の園があり、下書きの元の園と一致する。
5. Membershipのuser・organizationが下書きscopeと一致し、状態が `active` である。

許可時に返すのは元の `idempotencyKey`、下書きID、user、organizationだけである。別園画面から元の園へ黙って送る判断や、新しいIdempotency Keyの発行は行わない。

この `allowed: true` はネットワーク送信の認可証ではない。domainはSession DBや所属正本を照会できないため、呼出側は同じ送信request内で取得した最新のサーバー認証・認可結果を使い、API側でも本人・元の園・有効所属・payloadとIdempotency Keyの整合を最終検査しなければならない。古い判定結果をcacheして送信へ再利用してはならない。

## Web認証lifecycle接続（2026-09-28 JST）

WebのSession復元・失効・ログアウトから、下書きstoreの旧ユーザー清掃を呼び出す。
Sessionの公開応答には、表示用のname/emailとは別に、scope識別専用の不変`user.id`を含める。
Token、Cookie、Session本文はClientへ渡さず、emailをscope識別へ利用しない。

- 認証主体の切替はIndexedDBのactive-user marker読取、旧user全園削除、世代更新、新user marker保存を1 transactionで行う。
- logout／Session失効時も旧userの全園下書きを消去し、遅延して到着した旧write guardは`write_invalidated`として拒否する。
- 清掃失敗時は`cleanup_failed`状態として次userを復元せず、保存領域が復旧した後の明示再試行へ止める。
- active-user markerはuser IDと単調増加するmarker世代だけを保存する。認証情報は保存しない。
- Session取得・logout・全Session失効のHTTP処理を始める前に`captureTicket()`でuser IDとmarker世代を取得する。応答後のactivate／clearは、このticketが現在markerと一致するときだけ同一transaction内で実行する。
- 他tabが主体を切り替えた後の古い成功応答・401は`stale_ticket`として拒否する。A→B→Aや同じuserの再ログインでもmarker世代が変わるため、古い処理が新しい下書きを消去しない。初回復元401では、応答時のmarkerではなく取得済みticketのuserを清掃対象にする。
- 同一lifecycle内で新しい操作に置き換わった待機処理はstoreを呼ぶ前に破棄する。旧形式のmarker（世代なし）は世代0として読み取る。
- 全Session失効の401は認証終了として清掃する。503などの一時失敗では認証状態を維持し、logout成功扱いにしない。

これは認証lifecycleへの清掃接続までを検証するもので、下書きの自動保存・実データUI・自動再送を有効化する変更ではない。

## 今回未接続・未実施のGate

- Clientのネットワーク復旧eventとの接続
- 端末下書きのapp-level暗号化方針と実装
- APIでの最新Session・所属・payload hash・Idempotency整合の最終認可
- 自動再送、AI実行、R2、添付再選択、孤児file清掃
- Web／iOS実機でのT-OFF-01受入とT-SAFE-02全fixture

adapter単体では、native IndexedDBへの保存・再open復元・明示消去、user×園×feature分離、TTL、Idempotency維持、別tab revision競合、logout／account switch世代競合、容量超過、upgrade blocked、破損行、未知配列入力を検証する。Client認証eventへの清掃接続は実装済みだが、入力・自動保存・再送導線と実環境受入は未完了であり、Phase 0、親EPIC、端末オフライン受入、T-OFF-01全体が完了したとは判定しない。

2026-09-22 JSTにlocalhostの実ブラウザで、native IndexedDBへ合成下書きを保存し、ページ再読込後に本文と元のIdempotency Keyを復元し、full scope指定で明示消去した後に0件となることを確認した。実ユーザー、実認証、実Provider、remote storageは使用していない。
