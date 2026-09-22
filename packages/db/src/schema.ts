import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import { member, organization, user } from "./auth-schema.generated.js";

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

export const userAccountStates = sqliteTable(
  "user_account_states",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
    status: text("status").notNull(),
    version: integer("version").default(1).notNull(),
    createdAtMs: integer("created_at_ms").notNull(),
    updatedAtMs: integer("updated_at_ms").notNull(),
  },
  (table) => [
    check(
      "user_account_states_status",
      sql`${table.status} IN ('active', 'suspended', 'deleted')`,
    ),
    check(
      "user_account_states_version",
      sql`typeof(${table.version}) = 'integer' AND ${table.version} >= 1`,
    ),
    check(
      "user_account_states_timestamps",
      sql`typeof(${table.createdAtMs}) = 'integer' AND ${table.createdAtMs} >= 0 AND typeof(${table.updatedAtMs}) = 'integer' AND ${table.updatedAtMs} >= ${table.createdAtMs}`,
    ),
  ],
);

export const organizationStates = sqliteTable(
  "organization_states",
  {
    organizationId: text("organization_id")
      .primaryKey()
      .references(() => organization.id, { onDelete: "cascade" }),
    status: text("status").notNull(),
    version: integer("version").default(1).notNull(),
    createdAtMs: integer("created_at_ms").notNull(),
    updatedAtMs: integer("updated_at_ms").notNull(),
  },
  (table) => [
    check(
      "organization_states_status",
      sql`${table.status} IN ('active', 'suspended', 'deleted')`,
    ),
    check(
      "organization_states_version",
      sql`typeof(${table.version}) = 'integer' AND ${table.version} >= 1`,
    ),
    check(
      "organization_states_timestamps",
      sql`typeof(${table.createdAtMs}) = 'integer' AND ${table.createdAtMs} >= 0 AND typeof(${table.updatedAtMs}) = 'integer' AND ${table.updatedAtMs} >= ${table.createdAtMs}`,
    ),
  ],
);

export const membershipStates = sqliteTable(
  "membership_states",
  {
    memberId: text("member_id")
      .primaryKey()
      .references(() => member.id, { onDelete: "cascade" }),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    status: text("status").notNull(),
    version: integer("version").default(1).notNull(),
    createdAtMs: integer("created_at_ms").notNull(),
    updatedAtMs: integer("updated_at_ms").notNull(),
  },
  (table) => [
    uniqueIndex("membership_states_organization_user_unique").on(
      table.organizationId,
      table.userId,
    ),
    check(
      "membership_states_status",
      sql`${table.status} IN ('active', 'suspended')`,
    ),
    check(
      "membership_states_version",
      sql`typeof(${table.version}) = 'integer' AND ${table.version} >= 1`,
    ),
    check(
      "membership_states_timestamps",
      sql`typeof(${table.createdAtMs}) = 'integer' AND ${table.createdAtMs} >= 0 AND typeof(${table.updatedAtMs}) = 'integer' AND ${table.updatedAtMs} >= ${table.createdAtMs}`,
    ),
    index("membership_states_user_status_idx").on(table.userId, table.status),
    index("membership_states_organization_status_idx").on(
      table.organizationId,
      table.status,
    ),
  ],
);

export const membershipEvents = sqliteTable(
  "membership_events",
  {
    id: text("id").primaryKey(),
    operationId: text("operation_id").notNull(),
    payloadHash: text("payload_hash").notNull(),
    organizationId: text("organization_id").notNull(),
    subjectUserId: text("subject_user_id").notNull(),
    actorUserId: text("actor_user_id"),
    memberIdSnapshot: text("member_id_snapshot").notNull(),
    eventType: text("event_type").notNull(),
    previousStatus: text("previous_status"),
    nextStatus: text("next_status").notNull(),
    previousRole: text("previous_role"),
    nextRole: text("next_role").notNull(),
    occurredAtMs: integer("occurred_at_ms").notNull(),
    recordedAtMs: integer("recorded_at_ms").notNull(),
  },
  (table) => [
    uniqueIndex("membership_events_operation_unique").on(table.operationId),
    check(
      "membership_events_identifiers_nonempty",
      sql`length(trim(${table.id})) > 0 AND length(trim(${table.operationId})) > 0 AND length(trim(${table.payloadHash})) > 0 AND length(trim(${table.organizationId})) > 0 AND length(trim(${table.subjectUserId})) > 0 AND length(trim(${table.memberIdSnapshot})) > 0`,
    ),
    check(
      "membership_events_actor_nonempty",
      sql`${table.actorUserId} IS NULL OR length(trim(${table.actorUserId})) > 0`,
    ),
    check(
      "membership_events_type",
      sql`${table.eventType} IN ('joined', 'left', 'rejoined', 'role_changed')`,
    ),
    check(
      "membership_events_statuses",
      sql`(${table.previousStatus} IS NULL OR ${table.previousStatus} IN ('active', 'left', 'suspended')) AND ${table.nextStatus} IN ('active', 'left', 'suspended')`,
    ),
    check(
      "membership_events_roles",
      sql`(${table.previousRole} IS NULL OR ${table.previousRole} IN ('owner', 'admin', 'member')) AND ${table.nextRole} IN ('owner', 'admin', 'member')`,
    ),
    check(
      "membership_events_timestamps",
      sql`typeof(${table.occurredAtMs}) = 'integer' AND ${table.occurredAtMs} >= 0 AND typeof(${table.recordedAtMs}) = 'integer' AND ${table.recordedAtMs} >= ${table.occurredAtMs}`,
    ),
    index("membership_events_organization_occurred_idx").on(
      table.organizationId,
      table.occurredAtMs,
    ),
    index("membership_events_subject_occurred_idx").on(
      table.subjectUserId,
      table.occurredAtMs,
    ),
  ],
);

export const tenantTransactionGuards = sqliteTable(
  "tenant_transaction_guards",
  {
    id: text("id").primaryKey(),
    assertion: integer("assertion").notNull(),
  },
  (table) => [
    check("tenant_transaction_guards_assertion", sql`${table.assertion} = 1`),
  ],
);
