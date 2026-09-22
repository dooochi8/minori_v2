import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import { user } from "./auth-schema.generated.js";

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

export const emailVerificationChallenges = sqliteTable(
  "email_verification_challenges",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
    email: text("email").notNull(),
    purpose: text("purpose").default("registration_email").notNull(),
    activeGeneration: text("active_generation"),
    activeTokenHash: text("active_token_hash"),
    activeExpiresAtMs: integer("active_expires_at_ms"),
    consumedAtMs: integer("consumed_at_ms"),
    consumptionId: text("consumption_id"),
    pendingGeneration: text("pending_generation"),
    pendingTokenHash: text("pending_token_hash"),
    pendingExpiresAtMs: integer("pending_expires_at_ms"),
    pendingCreatedAtMs: integer("pending_created_at_ms"),
  },
  (table) => [
    uniqueIndex("email_verification_challenges_active_hash_unique").on(
      table.activeTokenHash,
    ),
    uniqueIndex("email_verification_challenges_pending_hash_unique").on(
      table.pendingTokenHash,
    ),
    check(
      "email_verification_challenges_email_nonempty",
      sql`length(trim(${table.email})) > 0`,
    ),
    check(
      "email_verification_challenges_purpose",
      sql`${table.purpose} = 'registration_email'`,
    ),
    check(
      "email_verification_challenges_active_group",
      sql`(${table.activeGeneration} IS NULL AND ${table.activeTokenHash} IS NULL AND ${table.activeExpiresAtMs} IS NULL AND ${table.consumedAtMs} IS NULL AND ${table.consumptionId} IS NULL) OR (${table.activeGeneration} IS NOT NULL AND length(trim(${table.activeGeneration})) > 0 AND ${table.activeTokenHash} IS NOT NULL AND length(${table.activeTokenHash}) = 64 AND typeof(${table.activeExpiresAtMs}) = 'integer' AND ${table.activeExpiresAtMs} >= 0)`,
    ),
    check(
      "email_verification_challenges_consumption_pair",
      sql`(${table.consumedAtMs} IS NULL AND ${table.consumptionId} IS NULL) OR (${table.consumedAtMs} IS NOT NULL AND typeof(${table.consumedAtMs}) = 'integer' AND ${table.consumedAtMs} >= 0 AND ${table.consumptionId} IS NOT NULL AND length(trim(${table.consumptionId})) > 0)`,
    ),
    check(
      "email_verification_challenges_pending_group",
      sql`(${table.pendingGeneration} IS NULL AND ${table.pendingTokenHash} IS NULL AND ${table.pendingExpiresAtMs} IS NULL AND ${table.pendingCreatedAtMs} IS NULL) OR (${table.pendingGeneration} IS NOT NULL AND length(trim(${table.pendingGeneration})) > 0 AND ${table.pendingTokenHash} IS NOT NULL AND length(${table.pendingTokenHash}) = 64 AND typeof(${table.pendingExpiresAtMs}) = 'integer' AND ${table.pendingExpiresAtMs} >= 0 AND typeof(${table.pendingCreatedAtMs}) = 'integer' AND ${table.pendingCreatedAtMs} >= 0)`,
    ),
  ],
);
