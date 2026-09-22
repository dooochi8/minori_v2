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

## 後続統合Gate

今回未接続・未実施の項目は次のとおり。

- 認証・業務API入口、SSE、ファイル、Export、検索へのポリシー接続
- Better Authの現在Session・Membership・園・対象を同一リクエストで再取得する処理
- DB Schema、Migration、所属イベント、招待、再入園、共有snapshot実装
- Role変更・退園と所属イベントをまとめるDB原子更新
- 最終owner数を条件付き更新・制約・更新件数確認で競合から保護する試験
- 実園データ、実環境、同時切替によるT-TENANT-01等の受入試験

`activeOwnerCount` は呼出側が読み取った事前条件であり、純粋関数だけでは同時操作に対する保証にならない。ADR-051に従い、統合時にDBの原子的な条件付き更新と失敗注入試験を追加するまでは「最後のowner保護を実環境で保証済み」と扱わない。
