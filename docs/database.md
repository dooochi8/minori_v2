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

Better AuthとOrganization pluginのSchemaはHIRANO-385で、採用バージョンの生成結果を同じMigration系列へ統合する。

現在のMigrationには外部キーがない。HIRANO-385で外部キーを追加する前に、D1 Migrationでの`PRAGMA defer_foreign_keys = true`の利用可否を検証し、テーブル再作成中だけ整合確認を遅延させる。`PRAGMA foreign_keys`の切替を一般的な回避策として増やさない。
