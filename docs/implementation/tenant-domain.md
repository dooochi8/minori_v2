# 園認可domain

対象Issue: HIRANO-374

関連要件: REQ-ORG-02、REQ-ORG-03、REQ-ORG-05、REQ-OPS-02

関連Test: T-TENANT-01、T-ROLE-01、T-MEMBER-01

## 実装した契約

`apps/api/src/domain/tenancy/policy.ts` は、APIやDBへ依存しない認可ポリシーを提供する。呼出側がサーバーで取得した次の現在値を渡し、戻り値の `allowed` が `true` の場合だけ後続処理へ進む。

- 確認済み本人とアカウント状態
- Sessionの主体、状態、有効期限
- 対象園の状態
- 本人の現在Membership、Role、状態
- 対象リソースの園、状態、所有者または共有範囲

公開関数は次の3つ。

- `authorizeTenantAccess`: 通常アクセスの園一致、状態、Role、所有・共有範囲を検査する
- `authorizeRoleChange`: Role変更前に操作権限、自己owner昇格、最後のowner喪失を検査する
- `authorizeMembershipExit`: 退園・除名前に操作権限と最後のowner喪失を検査する

拒否は固定のreason codeだけを返し、本文、Token、個人情報、対象IDを含めない。不明または文字列でないaction、真偽値でないメール確認状態、欠損した所有者・共有範囲、不正な時刻・識別子、同一本人の現在Membershipと対象MembershipのRole矛盾は許可へ倒さず `invalid_input` とする。有効期限と現在時刻が同じSessionは失効済みとして拒否する。公開するRole表と操作表は実行時にもfreezeし、呼出側から規則を変更できないようにする。

## Role許可表

| 操作 | owner | admin | member | 追加条件 |
|---|---:|---:|---:|---|
| AI利用 | 許可 | 許可 | 許可 | 有効所属と対象園一致 |
| 園削除・契約変更・owner移譲 | 許可 | 拒否 | 拒否 | ownerのみ |
| メンバー招待・園文書管理 | 許可 | 許可 | 拒否 | owner/admin |
| 個人の非共有本文 | 本人のみ | 本人のみ | 本人のみ | 管理Roleによる迂回なし |
| 園全員向け共有snapshot | 許可 | 許可 | 許可 | 有効所属と対象園一致 |
| 管理者限定共有snapshot | 許可 | 許可 | 作成者本人のみ | memberは他人の管理者限定共有を拒否 |
| 本文なし運用メタデータ | 許可 | 許可 | 拒否 | 非共有本文は対象外 |

表示中の「アクティブ園」は入力にも権限根拠にも使わない。対象リソースの `organizationId`、現在Membership、取得した園を一致させる。他園、退園済み・停止中Membership、未確認・停止・削除本人、失効Session、停止・削除園、停止・削除対象は拒否する。呼出側は各要求で現在のMembershipをサーバーから読み直し、過去の許可結果やクライアントが保持するMembershipを再利用しない。

## 検証範囲

`tests/tenancy-domain.test.mjs` は合成データだけを使い、3 Roleの許可表、他園差替え、主体不一致、未確認、Session境界、退園・停止、削除対象、Role不足、管理者による他人の非共有本文アクセス、共有範囲、自己owner昇格、最後のowner退園・降格を検証する。

この単体試験は純粋domainの決定だけを検証する。T-TENANT-01、T-ROLE-01、T-MEMBER-01の実環境受入完了を意味しない。

## 園所属一覧のローカル縦切り（HIRANO-374 / HIRANO-378）

認証済み本人の現在所属を表示する読み取り経路を追加した。親アプリは次のfactoryを `/api/v1` 配下へmountする。

```ts
createTenancyRouter({
  getVerifiedSession: resolveVerifiedSession,
  // 任意: 親アプリの共通Origin方針
  isTrustedOrigin: sameOrigin,
})
```

`resolveVerifiedSession` の戻り値は `Promise<{ sessionId: string; userId: string } | null>`、`sameOrigin` は `(request, bindings) => boolean` とする。

相対pathは `GET /organizations`、mount後の実URLは `GET /api/v1/organizations` とする。成功レスポンスは、園名表示に必要な最小projectionだけを返す。

```json
{
  "userId": "user-a",
  "organizations": [
    { "id": "garden-a", "name": "ひかり園", "slug": "hikari", "role": "owner" }
  ]
}
```

`userId` はrouterがD1で再検査したSession主体から生成する。クライアントは現在の認証Sessionの`user.id`と一致しない応答を適用しない。Session主体が未確定の間は一覧要求を送らず、主体変更時は旧試行を無効化するため、別タブのCookie切替や遅い応答で別利用者の一覧を表示しない。

一覧にはビジネス上の所属数制限とは別に、技術的な防御上限を設ける。D1は`ORGANIZATION_LIST_MAX_ITEMS + 1`（現在129件）まで取得し、129件目が存在した場合は部分成功にせず`503 TENANCY_UNAVAILABLE`とする。投影する識別子・園名・slug・Role・lifecycle statusはserver-sideで上限長と実長を検査し、上限超過や欠損はfail closedする。相関重複数は各`LIMIT 2`のbounded countで検査する。

クライアントも`GARDEN_LIST_MAX_ITEMS`（現在128件）、識別子128文字、園名256文字、slug128文字、JSON body 128KiBの防御上限を持つ。bodyは`response.json()`へ直接渡さずbounded readerで読み、配列・フィールド・server-derived `userId`を検証する。

routerが受け取るSessionは認可結果ではなくD1の検索ヒントである。router内で `session.id` と `session.user_id`、`expires_at`、絶対30日・未使用14日の期限、確認済み本人、`user_account_states`、現在の `member`、`membership_states`、`organization_states` を再取得する。欠損・未知値・所属の重複・別ユーザー／別園の組合せは `503 TENANCY_UNAVAILABLE` で停止し、データを返さない。期限切れ・主体不一致は `401 VERIFIED_SESSION_REQUIRED` とする。停止中の園・所属は一覧から除外し、所属がない本人だけが `200 { "organizations": [] }` になる。

このGETは副作用を持たないため、router自身はCSRFトークンを要求しない。親アプリが共通のOrigin方針を適用したい場合は、factoryの任意 `isTrustedOrigin` callbackで拒否できる。将来、表示中の園をサーバー状態として更新するPOSTを追加する場合は、このcallbackを必須にし、Session・Membershipを同一トランザクションで再検査する。

クライアントは `loading`、`unconnected`（未mountの404を含む）、`empty`、`failed`、`ready` を分離する。ready時の選択は表示上のcontextだけで、認可・保存キー・AI Runの園IDには使わない。再取得では開始時点の選択IDを保持し、所属から消えた場合だけ先頭の現在所属へ戻す。AbortControllerと試行世代で、遅い旧応答・旧401が現在の表示やSessionを上書きしないようにする。

`createApp` は `GET /api/v1/organizations` をmountし、既存のBetter Auth Cookieから検証済みSessionを解決する。ホームと設定は公開Sessionの `user.id` を期待主体として渡す。401または一覧の主体不一致ではSessionを再取得し、遅い一覧応答だけで新しいアカウントをログアウト扱いにしない。

専用検証は `apps/api/tests/tenancy-router.test.mjs`、`apps/api/tests/tenancy-auth-integration.test.mjs`、`tests/garden-model.test.mjs`、`tests/garden-ui.test.mjs` に置いた。実Session Cookieとlocal D1を通す結合テストで、本人2園・別本人1園の分離、queryによる主体差替え拒否、停止所属の除外、所属なし、期限切れ、本人停止、logout後の拒否を確認する。これはremote D1、実園データ、iOS実機での受入完了を意味しない。

## 現在MembershipのDB原子更新

`apps/api/src/domain/tenancy/membership-service.ts` は、HTTP routerから呼ばれるサーバー内部の原子更新境界として次を提供する。

- `changeMembershipRole`: 現在Roleを条件付き更新し、`membership_states.version`、所属イベント、本文なし監査を同一D1 transactionで確定する
- `exitMembership`: Better Authの現在Membershipである`member`行を物理削除し、cascadeで現在stateを消した後も、独立した所属イベントsnapshotと本文なし監査を保持する

各要求では、DBから現在のSession、メール確認、`user_account_states`、`organization_states`、actor／targetの`member`と`membership_states`、active owner数を読み直す。SessionはHIRANO-388の契約と同じidle 14日・absolute 30日をこの非公開service内のprivate定数で検査し、`expires_at`が未来でも`updated_at`または`created_at`の境界到達時に拒否する。state行欠損、active以外、stateとmemberの主体不一致、同じ園・本人の重複Membership、他園、Role不足を許可へ倒さない。表示中のactive organizationは参照しない。HIRANO-388統合時に定数の共通化要否を確認する。

初回認可の後も、条件付き`UPDATE`／`DELETE`内でSessionの`expires_at`・`created_at`・`updated_at`とidle/absolute境界、本人確認、lifecycle status/version、actor Role/state version、target Role/state version、園・本人一致、重複数、owner数を再照合する。先行DML直後にもSession時刻をguardで再検査し、事前取得後に時刻情報が変わった場合は全体をrollbackする。先行DMLが0件なら`tenant_transaction_guards`のCHECK違反を起こし、D1 `batch()` 全体をrollbackする。Role更新後のstate version更新が0件の場合も同じguardを再評価する。guard行は成功transactionの最後に削除し、業務履歴には残さない。eventまたはauditのINSERTが失敗した場合も、Role変更／退園を含むtransaction全体をrollbackする。

所属イベントの`operation_id`は一意で、operation種別・園・actor・対象Membership・次Roleから作るpayload hashを保存する。現在有効なSession、本人state、園stateを確認した後に限り、同じoperation ID・同じpayloadは`replayed`として最小結果を返す。同じoperation IDの異なるpayloadは拒否する。退園再送でMembershipや旧Roleを復元しない。

このサービスをRole変更・退園の唯一の原子writerとして使う。Better Auth Organization pluginのRole変更／退園endpointをそのまま公開せず、Pluginによる別transaction更新の後にhookで履歴を足す構成は採用しない。

## Membership Role変更・退園 HTTP縦切り（HIRANO-374）

`apps/api/src/transport/tenancy/membership-router.ts` は、上記の原子的serviceだけをwriterとして呼び出す薄いHTTP境界である。親アプリは `/api/v1` 配下へmountする。

- `PATCH /organizations/{organizationId}/members/{membershipId}/role`
  - JSON body: `{ "role": "owner" | "admin" | "member", "operationId": "..." }`
- `DELETE /organizations/{organizationId}/members/{membershipId}`
  - JSON body: `{ "operationId": "..." }`

router factoryには、`getVerifiedSession(request, bindings)`、`isTrustedOrigin(request, bindings)`、親の4KiB bounded `readJson(request)`を必須注入する。Origin判定は戻り値が厳密に`true`の場合だけ通し、callback例外・Session解決例外・bounded reader例外は安全側へ倒す。Sessionから得た`sessionId`と`userId`、router内のserver clockだけをserviceへ渡し、bodyやpathのactor／session／時刻申告は受けない。path IDは128文字、operationIdは16–128文字の英数系識別子、Roleは固定3値、unknown field・配列・null・型違いは400で拒否する。

成功は`{ "ok": true }`、同一operationの同一payload再送だけ`{ "ok": true, "replayed": true }`を返す。入力不正、Session失効、権限拒否、状態競合、内部状態異常は固定codeと固定メッセージへ写像し、reason・ID・内部例外を本文へ漏らさない。成功・失敗を問わず`cache-control: no-store`と`pragma: no-cache`を付ける。`MEMBERSHIP_UNAVAILABLE`は欠損・重複stateやservice例外を含むため、クライアントは成功扱いにせず再試行可能な失敗として表示する。

専用 `apps/api/tests/membership-router.test.mjs` はlocal D1の合成Membershipだけで、Role変更、退園と履歴保持、replay、Origin／Session、body偽装・unknown field、ID／operationId bounds、4KiB reader失敗、idle期限、最後のowner、operation conflict、重複Membership、state欠損・不整合を確認する。

`createApp` はrouterを `/api/v1` 配下へmountし、既存Better Auth Cookie、Origin判定、4KiB readerを注入する。`service-auth-integration.test.mjs`で実際に発行したローカルCookieを使い、本人の変更・退園、別園と別主体の拒否、Origin欠落・不一致、最後のowner保護、replay、Session期限を確認する。account state欠損は503で閉じ、破損を通常の停止・削除と混同して有効Sessionを破棄しない。cross-originブラウザ、remote D1、実園の受入は未実施である。

`apps/api/tests/tenant-db.test.mjs` はlocal D1と正式Migrationを使い、正常系に加えて次を検証する。

- state欠損・停止、自己owner昇格、別園、actor／target重複Membership
- `expires_at`が未来でもidle 14日・absolute 30日の境界で初回操作とreceipt replayを拒否
- 初回取得後にSession時刻が変わったRole変更／退園の完全rollback
- 退園後の新規要求拒否、認証済み同一operation再送、異payload衝突
- actorの降格／退園後の再要求拒否
- 最後のowner二人による同時降格／同時退園で一人を保持
- 条件付きRole更新／退園が0件の場合の副作用0件
- Role更新後のstate version更新0件、event失敗、audit失敗による完全rollback
- 退園後も所属イベントsnapshotを保持し、現在Membership/stateは復元しないこと

## 後続統合Gate

今回未接続・未実施の項目は次のとおり。

- 未接続のSSE、Export、検索等へのポリシー接続（園一覧、Role変更・退園、AI受付、ファイル確定・取得のローカルmountは接続済み）
- Role変更・退園のClient/iOS UI、cross-originブラウザ、公開環境での結合検証
- 招待、再入園、共有snapshot実装。再入園では新member IDとstateを同一transactionで作り、旧Roleを自動復元しない
- 新規Organization／Membership作成時にstateを同一transactionで生成するworkflow
- 実園データ、実環境、同時切替によるT-TENANT-01等の受入試験

純粋domainの`activeOwnerCount`は単独では競合保証にならない。DBサービスはowner数を条件付きSQL内でも再評価し、local D1の同時操作試験を通している。ただし実園未検証のため、T-TENANT-01、T-ROLE-01、T-MEMBER-01の実環境受入完了とは扱わない。
