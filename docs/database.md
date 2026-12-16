# Database migration

Drizzle SchemaとDrizzle KitがSQL Migrationの唯一の正本である。Schema変更は`packages/db/src/schema.ts`へ行い、`packages/db`で`pnpm db:generate`を実行して、生成されたSQLとsnapshotを同じ変更に含める。

D1への適用にはWranglerを使う。WranglerによるMigration作成、Dashboardでの手動Schema変更、`drizzle-kit push`、アプリ起動時の自動Migrationは行わない。

## Local verification

```bash
pnpm --filter @minori/db test
```

テストは一時的なローカルD1だけを使用し、空DB適用、再適用、実Migration間のupgrade、途中失敗時のrollbackと復旧、SQLite制約を確認する。Cloudflareのremote databaseや認証情報は使用しない。

## Recovery rule

適用済みMigrationは編集しない。未適用Migrationが失敗した場合は、失敗時点の`d1_migrations`とSchemaを確認し、原因を修正してから再適用する。適用済み環境の変更が必要な場合は、既存SQLを書き換えず新しいMigrationを追加する。

データを失った・壊したときに remote D1 を Time Travel で過去の時点へ戻す手順と、戻したあとの再適用は [復旧手順と障害の連絡](recovery.md) にある。表を足す Migration では、`scripts/recovery-reapply.mjs` の `TABLE_RECOVERY_POLICY` にその表を足す（足さないと `tests/recovery-reapply.test.mjs` が落ちる）。

Better AuthとOrganization pluginのSchemaはHIRANO-385で、採用バージョンの生成結果を同じMigration系列へ統合する。

## Better Auth schema

採用バージョンはBetter Auth `1.7.5`、公式CLI package `auth` `1.7.5`である。いずれも2026-09-15 JST公開の安定版で、導入時点の24時間minimum release ageを満たす。Drizzle adapterの生成契約も`1.7.5`へ揃える。

Schemaの再生成は次で行う。

```bash
pnpm --filter @minori/db auth:schema:generate
pnpm --filter @minori/db db:generate
```

`packages/db/auth-schema.config.ts`はSchema生成専用で、公式CLIへDrizzle／SQLiteを明示する。生成結果は`packages/db/src/auth-schema.generated.ts`へ保存し、手編集しない。Organization pluginは基本構成だけを有効にし、TeamsとDynamic Access Controlは追加していない。生成後は差分をreviewし、Drizzle Kitが作るSQLとsnapshotを同じMigration系列へ含める。`auth migrate`、起動時Migration、別の認証Migration系列は使わない。

`0003_better-auth-organization.sql`はcoreの`user`、`session`、`account`、`verification`と、Organization pluginの`organization`、`member`、`invitation`を追加する。公式生成Schemaどおり、account／sessionからuser、memberからuser／organization、invitationからuser／organizationへ外部キーを持ち、削除時はcascadeする。

これはSchema導入だけであり、runtime認証機能を有効化したことを意味しない。メール確認前の通常Session禁止、完全招待制、最後のowner保護、招待の再送／二重受諾防止はAPI側の後続実装と試験が必要である。また公式生成Schemaには`member(organization_id, user_id)`の複合UNIQUEと`session.active_organization_id`の外部キーはないため、アクティブ園を認可根拠にせず、所属の重複と競合はruntime統合時に別途解決する。

根拠は[Better AuthのDatabase／Schema生成](https://better-auth.com/docs/concepts/database)、[Drizzle adapter](https://better-auth.com/docs/adapters/drizzle)、[Organization plugin](https://better-auth.com/docs/plugins/organization)である。

## D1 foreign keys

D1はqueryとMigrationを含めて既定で外部キーを強制し、各queryを暗黙transaction内で実行する。このためMigration中の`PRAGMA foreign_keys = OFF`を回避策として使わない。将来、外部キーを持つテーブルの再作成で一時的に参照順を崩す必要がある場合だけ、先頭で`PRAGMA defer_foreign_keys = ON`を指定し、transaction終了までに整合を回復させる。未解決の違反が残ればMigration全体を失敗させる。

既存`0002_audit-log-constraints.sql`は外部キー導入前の履歴として変更しない。後続Migrationへ同じ`foreign_keys`切替をコピーしない。`0003`は新規テーブル追加だけで参照整合を崩さないため、defer指定自体が不要である。根拠は[Cloudflare D1のforeign key資料](https://developers.cloudflare.com/d1/sql-api/foreign-keys/)と[D1 Migrations](https://developers.cloudflare.com/d1/reference/migrations/)である。
