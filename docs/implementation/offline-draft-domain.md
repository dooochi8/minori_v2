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

`createOfflineDraft` は呼出側が承認済み設定から渡す有限・正の `ttlMs` を必須とする。domain側に既定TTLは置かない。期限は作成時に固定し、編集で延長しない。期限ちょうどを失効として扱う。復元時は未来の作成・更新時刻、前後関係が不正な時刻、期限切れを拒否する。

collection操作は次を提供する。

- 同一 `userId × organizationId` の有効下書きだけを取得
- full scope指定による1件消去、scope単位の明示消去
- logoutとaccount切替時に旧userの全園下書きを消去
- 期限切れ消去
- 同じdraftを別user・別園・別operationへ移す更新を拒否
- 同じdraftのfeature、作成時刻、失効時刻を固定し、`updatedAtMs` の逆行を拒否
- 元のIdempotency Keyの変更と、同一scope内の別draftへの再利用を拒否

collectionは不変配列を返す純粋関数であり、複数process・複数tab・永続storage間の原子的競合制御を保証しない。永続adapter実装時にtransactionまたは同等の排他を別途検証する。

## 再送判定

`decideOfflineDraftResend` はfail-closedで次を確認する。

1. 下書きが期限内である。
2. SessionとMembershipを送信直前にserver確認したsnapshotがあり、その `checkedAtMs` が判定の `nowMs` と一致する。
3. Sessionが有効期限内かつメール確認済みで、Session userと下書きuserが一致する。
4. 現在画面で選択中の園があり、下書きの元の園と一致する。
5. Membershipのuser・organizationが下書きscopeと一致し、状態が `active` である。

許可時に返すのは元の `idempotencyKey`、下書きID、user、organizationだけである。別園画面から元の園へ黙って送る判断や、新しいIdempotency Keyの発行は行わない。

この `allowed: true` はネットワーク送信の認可証ではない。domainはSession DBや所属正本を照会できないため、呼出側は同じ送信request内で取得した最新のサーバー認証・認可結果を使い、API側でも本人・元の園・有効所属・payloadとIdempotency Keyの整合を最終検査しなければならない。古い判定結果をcacheして送信へ再利用してはならない。

## 今回未接続・未実施のGate

- IndexedDB等への端末実永続化と暗号化・容量・複数tab競合の検証
- logout／account切替event、UI、ネットワーク復旧eventとの接続
- APIでの最新Session・所属・payload hash・Idempotency整合の最終認可
- 自動再送、AI実行、R2、添付再選択、孤児file清掃
- Web／iOS実機でのT-OFF-01受入とT-SAFE-02全fixture

したがって、このdomain単体テストだけでPhase 0、親EPIC、端末オフライン受入、DB永続性、同時操作安全性が完了したとは判定しない。
