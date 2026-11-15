# 園への招待の状態遷移

owner・admin が送る招待の状態。状態IDは `apps/api/src/domain/tenancy/invitation-service.ts` の `InvitationStatus` と同じ。`apps/api/tests/invitation-property.test.mjs` が、ローカルD1（Miniflare）の上でランダムな操作列（作成・再送・取消・最新リンクでの受け入れ・古いリンクでの受け入れ・7日経過）を招待APIに与え、観測した状態の変化がすべて下の図の辺であることと不変条件を検査する。

関連: REQ-ORG-04（T-INVITE-01）。

```mermaid
stateDiagram-v2
  state "招待中" as pending
  state "参加済み" as accepted
  state "期限切れ" as expired
  state "取消済み" as revoked
  [*] --> pending : 招待を送信（7日の期限）
  pending --> pending : 再送（新しいリンク。古いリンクは無効）
  pending --> accepted : 招待された本人が最新のリンクで受け入れ
  pending --> expired : 7日を過ぎた
  pending --> revoked : 招待を取消
  expired --> pending : 再送（同じ招待を新しい期限で戻す）
  expired --> revoked : 招待を取消
  accepted --> [*]
  revoked --> [*]
```

## 不変条件（プロパティテスト）

- 1人の利用者は1つの園に二重に参加しない。
- 再送の前に発行した古いリンクは、どの時点でも受け入れに使えない。
- 参加済み・取消済みの招待は、再送・取消・受け入れのどれでも別の状態に戻らない。
- 期限切れの招待を再送すると、同じ招待IDのまま招待中に戻る。
- 受け入れが成功するのは、招待中かつ期限内で、最新のリンクを本人が使ったときだけ。
