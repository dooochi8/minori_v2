# オフライン下書きの状態遷移

利用者が通信できないときに端末へ一時保存する下書きの状態。実装は `packages/features/src/offline/offline-draft.ts`。`tests/offline-draft-property.test.mjs` が、ランダムな操作列（保存・更新・時間経過・ログアウト・アカウント切替・園の下書き消去）を実装と単純なモデルの両方に与え、結果が一致することと下の不変条件を検査する。図の辺（「消去」へ入る辺は末尾の `[理由]` ごと）は、同じテストが実装の操作（保存・更新・再送の判定・受付後の消去・期限切れ・ログアウトと切替・破棄・園の下書き消去）で観測した遷移と一致することを検査する。「保持」の辺は、止められた下書きが残り、条件が整えば再送できることで確かめる。再送を止める理由の一覧は、実装の `OfflineDraftResendBlockedReason` と一致することをテストで検査する。

関連: REQ-PLAT-02（T-OFF-01）。

```mermaid
stateDiagram-v2
  state "端末に保存済み" as saved
  state "再送の判定" as deciding
  state "元の園へ再送" as resending
  state "再送しない" as blocked
  state "消去" as cleared
  [*] --> saved : 入力して一時保存（7日の期限）
  saved --> saved : 同じ下書きを更新（期限と冪等キーは変えない）
  saved --> deciding : 通信が戻り、送信直前にサーバーでSessionと所属を確認
  deciding --> resending : すべての条件を満たす
  deciding --> blocked : いずれかの条件を満たさない
  blocked --> saved : 条件が整うまで保持
  resending --> cleared : 送信を受け付けた
  saved --> cleared : 7日を過ぎた [expired]
  saved --> cleared : ログアウト・アカウント切替 [signout]
  saved --> cleared : 利用者が下書きを破棄 [discard]
  saved --> cleared : 園の下書きをまとめて消去 [scope]
  cleared --> [*]
```

## 再送しない理由

| 理由 | 利用者から見た意味 |
|---|---|
| `draft_expired` | 保存から7日を過ぎた |
| `server_check_missing` | 送信直前のサーバー確認がない |
| `server_check_not_current` | サーバー確認が送信と同じ時点のものではない |
| `session_missing` | ログインしていない |
| `session_invalid` | Sessionが無効か期限切れ |
| `email_unverified` | メール確認が済んでいない |
| `user_mismatch` | 下書きを作った人と今の利用者が違う |
| `organization_not_selected` | 園を選んでいない |
| `organization_mismatch` | 下書きを作った園と今の園が違う |
| `membership_missing` | 園の所属が確認できない |
| `membership_mismatch` | 所属の利用者か園が下書きと違う |
| `membership_inactive` | 退園または停止中 |

## 不変条件（プロパティテスト）

- 一覧に出る下書きは、指定した利用者・園のもので、期限内のものだけ。
- ログアウト・アカウント切替のあと、その利用者の下書きは1件も残らない。ほかの利用者の下書きは変わらない。
- 同じ利用者・園の中で、冪等キーは1つの下書きだけを指す。既存の下書きは期限と冪等キーを変えない。
- 再送が許可されるのは、期限内で、送信と同時点のサーバー確認があり、Sessionが有効でメール確認済み、利用者・園・所属が下書きと一致して所属が有効なときだけ。許可した再送は必ず元の園と元の冪等キーを使う。
