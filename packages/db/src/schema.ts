import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";

export * from "./auth-schema.generated.js";

export const auditLogs = sqliteTable(
  "audit_logs",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    actorUserId: text("actor_user_id"),
    action: text("action").notNull(),
    targetType: text("target_type"),
    targetId: text("target_id"),
    result: text("result"),
    createdAtMs: integer("created_at_ms").notNull(),
  },
  (table) => [
    check(
      "audit_logs_organization_id_nonempty",
      sql`length(trim(${table.organizationId})) > 0`,
    ),
    check(
      "audit_logs_action_nonempty",
      sql`length(trim(${table.action})) > 0`,
    ),
    check(
      "audit_logs_created_at_ms_nonnegative",
      sql`typeof(${table.createdAtMs}) = 'integer' AND ${table.createdAtMs} >= 0`,
    ),
    check(
      "audit_logs_target_pair",
      sql`(${table.targetType} IS NULL AND ${table.targetId} IS NULL) OR (${table.targetType} IS NOT NULL AND ${table.targetId} IS NOT NULL AND length(trim(${table.targetType})) > 0 AND length(trim(${table.targetId})) > 0)`,
    ),
    index("audit_logs_organization_created_at_idx").on(
      table.organizationId,
      table.createdAtMs,
    ),
  ],
);
