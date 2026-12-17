import { readFile } from "node:fs/promises";

const MIGRATIONS = new URL("../../../../packages/db/drizzle/", import.meta.url);

async function statements(name) {
  const migration = await readFile(new URL(name, MIGRATIONS), "utf8");
  return migration.split("--> statement-breakpoint").map((statement) => statement.trim()).filter(Boolean);
}

export async function applyUsageSchema(database) {
  const grants = (await statements("0036_organization-quota-grants.sql"))
    .filter((statement) => /organization_quota_grants/u.test(statement) && !/operator_audit_logs/u.test(statement));
  for (const statement of [...await statements("0006_rich_nehzno.sql"), ...grants]) {
    await database.prepare(statement).run();
  }
}
