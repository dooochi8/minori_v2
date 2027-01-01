import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

import { member, organization, user } from "./auth-schema.generated.js";

export * from "./auth-schema.generated.js";

const TEXT_FEATURE_ID_LIST = sql.raw("'mail', 'seisaku', 'youroku', 'geki', 'otayori', 'denwa', 'hiyari', 'asobi', 'hattatsu', 'ehon', 'kotoba'");
const SUPPORT_RESOURCE_TYPE_LIST = sql.raw("'ai_run', 'shared_artifact', 'organization_settings'");
const FEATURE_ID_LIST = sql.raw("'mail', 'seisaku', 'nurie', 'illust', 'unlimited', 'youroku', 'geki', 'otayori', 'denwa', 'hiyari', 'asobi', 'hattatsu', 'ehon', 'kotoba'");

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
    index("audit_logs_created_at_idx").on(table.createdAtMs),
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

export const authRateLimitCounters = sqliteTable(
  "auth_rate_limit_counters",
  {
    dimension: text("dimension").notNull(),
    keyHash: text("key_hash").notNull(),
    windowStartMs: integer("window_start_ms").notNull(),
    requestCount: integer("request_count").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.dimension, table.keyHash] }),
    check(
      "auth_rate_limit_counters_dimension",
      sql`${table.dimension} IN ('email', 'source')`,
    ),
    check(
      "auth_rate_limit_counters_key_hash",
      sql`length(${table.keyHash}) = 64`,
    ),
    check(
      "auth_rate_limit_counters_window_start_ms",
      sql`typeof(${table.windowStartMs}) = 'integer' AND ${table.windowStartMs} >= 0`,
    ),
    check(
      "auth_rate_limit_counters_request_count",
      sql`typeof(${table.requestCount}) = 'integer' AND ${table.requestCount} >= 0`,
    ),
    index("auth_rate_limit_counters_window_start_idx").on(table.windowStartMs),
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
    isTest: integer("is_test").default(0).notNull(),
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
      "organization_states_is_test",
      sql`typeof(${table.isTest}) = 'integer' AND ${table.isTest} IN (0, 1)`,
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

// Kept separate from generated Better Auth tables: this is the atomic
// application workflow, and the raw Organization invitation API stays closed.
export const tenantInvitations = sqliteTable(
  "tenant_invitations",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "restrict" }),
    recipientEmail: text("recipient_email").notNull(),
    role: text("role").notNull(),
    status: text("status").notNull(),
    tokenHash: text("token_hash").notNull(),
    tokenVersion: integer("token_version").notNull(),
    expiresAtMs: integer("expires_at_ms").notNull(),
    createdAtMs: integer("created_at_ms").notNull(),
    updatedAtMs: integer("updated_at_ms").notNull(),
    inviterId: text("inviter_id").notNull().references(() => user.id, { onDelete: "restrict" }),
    acceptedAtMs: integer("accepted_at_ms"),
    revokedAtMs: integer("revoked_at_ms"),
  },
  (table) => [
    uniqueIndex("tenant_invitations_token_unique").on(table.tokenHash),
    uniqueIndex("tenant_invitations_pending_recipient_unique")
      .on(table.organizationId, table.recipientEmail).where(sql`${table.status} = 'pending'`),
    index("tenant_invitations_organization_status_idx").on(table.organizationId, table.status),
    check(
      "tenant_invitations_identifiers",
      sql`length(trim(${table.id})) > 0 AND length(trim(${table.organizationId})) > 0 AND length(trim(${table.inviterId})) > 0 AND length(${table.recipientEmail}) BETWEEN 3 AND 254 AND ${table.recipientEmail} = lower(trim(${table.recipientEmail})) AND length(${table.tokenHash}) = 64 AND ${table.tokenHash} NOT GLOB '*[^0-9a-f]*'`,
    ),
    check("tenant_invitations_role", sql`${table.role} IN ('admin', 'member')`),
    check(
      "tenant_invitations_state",
      sql`(${table.status} IN ('pending', 'expired') AND ${table.acceptedAtMs} IS NULL AND ${table.revokedAtMs} IS NULL) OR (${table.status} = 'accepted' AND typeof(${table.acceptedAtMs}) = 'integer' AND ${table.acceptedAtMs} >= ${table.createdAtMs} AND ${table.revokedAtMs} IS NULL) OR (${table.status} = 'revoked' AND typeof(${table.revokedAtMs}) = 'integer' AND ${table.revokedAtMs} >= ${table.createdAtMs} AND ${table.acceptedAtMs} IS NULL)`,
    ),
    check(
      "tenant_invitations_numbers",
      sql`typeof(${table.tokenVersion}) = 'integer' AND ${table.tokenVersion} >= 1 AND typeof(${table.createdAtMs}) = 'integer' AND ${table.createdAtMs} >= 0 AND typeof(${table.updatedAtMs}) = 'integer' AND ${table.updatedAtMs} >= ${table.createdAtMs} AND typeof(${table.expiresAtMs}) = 'integer' AND ${table.expiresAtMs} > ${table.createdAtMs}`,
    ),
  ],
);

export const tenantInvitationDeliveries = sqliteTable(
  "tenant_invitation_deliveries",
  {
    id: text("id").primaryKey(),
    invitationId: text("invitation_id").notNull().references(() => tenantInvitations.id, { onDelete: "restrict" }),
    organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "restrict" }),
    actorUserId: text("actor_user_id").notNull().references(() => user.id, { onDelete: "restrict" }),
    operationId: text("operation_id").notNull(),
    operationKind: text("operation_kind").notNull(),
    tokenVersion: integer("token_version").notNull(),
    status: text("status"),
    providerId: text("provider_id"),
    payloadHash: text("payload_hash").notNull(),
    createdAtMs: integer("created_at_ms").notNull(),
    updatedAtMs: integer("updated_at_ms").notNull(),
  },
  (table) => [
    uniqueIndex("tenant_invitation_deliveries_operation_unique").on(table.operationId),
    uniqueIndex("tenant_invitation_deliveries_version_unique")
      .on(table.invitationId, table.tokenVersion)
      .where(sql`${table.operationKind} IN ('create', 'resend')`),
    index("tenant_invitation_deliveries_invitation_created_idx").on(table.invitationId, table.createdAtMs),
    check(
      "tenant_invitation_deliveries_identifiers",
      sql`length(trim(${table.id})) > 0 AND length(trim(${table.invitationId})) > 0 AND length(trim(${table.organizationId})) > 0 AND length(trim(${table.actorUserId})) > 0 AND length(${table.operationId}) BETWEEN 16 AND 128 AND length(${table.payloadHash}) = 64 AND ${table.payloadHash} NOT GLOB '*[^0-9a-f]*'`,
    ),
    check(
      "tenant_invitation_deliveries_state",
      sql`(${table.operationKind} IN ('create', 'resend') AND ${table.status} IS NOT NULL AND ${table.status} IN ('queued', 'sent', 'failed', 'unknown')) OR (${table.operationKind} IN ('accept', 'revoke') AND ${table.status} IS NULL AND ${table.providerId} IS NULL)`,
    ),
    check(
      "tenant_invitation_deliveries_numbers",
      sql`typeof(${table.tokenVersion}) = 'integer' AND ${table.tokenVersion} >= 1 AND typeof(${table.createdAtMs}) = 'integer' AND ${table.createdAtMs} >= 0 AND typeof(${table.updatedAtMs}) = 'integer' AND ${table.updatedAtMs} >= ${table.createdAtMs}`,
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

export const usageTransactionGuards = sqliteTable(
  "usage_transaction_guards",
  {
    id: text("id").primaryKey(),
    assertion: integer("assertion").notNull(),
  },
  (table) => [
    check("usage_transaction_guards_assertion", sql`${table.assertion} = 1`),
  ],
);

export const quotaBalances = sqliteTable(
  "quota_balances",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    userId: text("user_id"),
    userScopeKey: text("user_scope_key").notNull(),
    featureId: text("feature_id").notNull(),
    periodKey: text("period_key").notNull(),
    unit: text("unit").notNull(),
    limitAmount: integer("limit_amount").notNull(),
    heldAmount: integer("held_amount").default(0).notNull(),
    consumedAmount: integer("consumed_amount").default(0).notNull(),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("quota_balances_scope_unique").on(
      table.organizationId,
      table.userScopeKey,
      table.featureId,
      table.periodKey,
      table.unit,
    ),
    check(
      "quota_balances_scope_nonempty",
      sql`length(trim(${table.organizationId})) > 0 AND length(trim(${table.userScopeKey})) > 0 AND length(trim(${table.featureId})) > 0 AND length(trim(${table.periodKey})) > 0 AND length(trim(${table.unit})) > 0`,
    ),
    check(
      "quota_balances_user_scope_key",
      sql`${table.userScopeKey} = CASE WHEN ${table.userId} IS NULL THEN 'null' ELSE 'user:' || ${table.userId} END`,
    ),
    check(
      "quota_balances_amounts",
      sql`typeof(${table.limitAmount}) = 'integer' AND ${table.limitAmount} >= 0 AND typeof(${table.heldAmount}) = 'integer' AND ${table.heldAmount} >= 0 AND typeof(${table.consumedAmount}) = 'integer' AND ${table.consumedAmount} >= 0`,
    ),
    index("quota_balances_organization_period_idx").on(
      table.organizationId,
      table.periodKey,
    ),
  ],
);

export const quotaReservations = sqliteTable(
  "quota_reservations",
  {
    id: text("id").primaryKey(),
    sourceEventKey: text("source_event_key").notNull(),
    sourceEventFingerprint: text("source_event_fingerprint").notNull(),
    organizationId: text("organization_id").notNull(),
    userId: text("user_id"),
    userScopeKey: text("user_scope_key").notNull(),
    featureId: text("feature_id").notNull(),
    runId: text("run_id").notNull(),
    periodKey: text("period_key").notNull(),
    periodStartsAtUtc: text("period_starts_at_utc").notNull(),
    periodEndsAtUtc: text("period_ends_at_utc").notNull(),
    userCreditUnit: text("user_credit_unit").notNull(),
    reservedUserCredits: integer("reserved_user_credits").notNull(),
    reservedProviderCostJpyMicros: integer("reserved_provider_cost_jpy_micros").notNull(),
    heldUserCredits: integer("held_user_credits").notNull(),
    heldProviderCostJpyMicros: integer("held_provider_cost_jpy_micros").notNull(),
    consumedUserCredits: integer("consumed_user_credits").notNull(),
    status: text("status").notNull(),
    providerUsageState: text("provider_usage_state").notNull(),
    intendedDisposition: text("intended_disposition"),
    pendingReconciliationAttemptId: text("pending_reconciliation_attempt_id"),
    pendingProviderRequestId: text("pending_provider_request_id"),
    reservedAt: text("reserved_at").notNull(),
    stateJson: text("state_json").notNull(),
    version: integer("version").default(1).notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("quota_reservations_source_event_unique").on(table.sourceEventKey),
    uniqueIndex("quota_reservations_run_unique").on(table.runId),
    check(
      "quota_reservations_scope_nonempty",
      sql`length(trim(${table.organizationId})) > 0 AND length(trim(${table.userScopeKey})) > 0 AND length(trim(${table.featureId})) > 0 AND length(trim(${table.runId})) > 0`,
    ),
    check(
      "quota_reservations_user_scope_key",
      sql`${table.userScopeKey} = CASE WHEN ${table.userId} IS NULL THEN 'null' ELSE 'user:' || ${table.userId} END`,
    ),
    check(
      "quota_reservations_amounts",
      sql`typeof(${table.reservedUserCredits}) = 'integer' AND ${table.reservedUserCredits} >= 0 AND typeof(${table.reservedProviderCostJpyMicros}) = 'integer' AND ${table.reservedProviderCostJpyMicros} > 0 AND typeof(${table.heldUserCredits}) = 'integer' AND ${table.heldUserCredits} >= 0 AND typeof(${table.heldProviderCostJpyMicros}) = 'integer' AND ${table.heldProviderCostJpyMicros} >= 0 AND typeof(${table.consumedUserCredits}) = 'integer' AND ${table.consumedUserCredits} >= 0`,
    ),
    check(
      "quota_reservations_status",
      sql`${table.status} IN ('pending', 'settled', 'released', 'reconcile')`,
    ),
    check(
      "quota_reservations_provider_usage_state",
      sql`${table.providerUsageState} IN ('reserved', 'unknown', 'confirmed')`,
    ),
    check(
      "quota_reservations_disposition",
      sql`${table.intendedDisposition} IS NULL OR ${table.intendedDisposition} IN ('settled', 'released')`,
    ),
    check(
      "quota_reservations_version",
      sql`typeof(${table.version}) = 'integer' AND ${table.version} >= 1`,
    ),
    index("quota_reservations_organization_period_idx").on(
      table.organizationId,
      table.periodKey,
    ),
    index("quota_reservations_user_period_idx").on(table.userId, table.periodKey),
    index("quota_reservations_feature_period_idx").on(
      table.featureId,
      table.periodKey,
    ),
  ],
);

export const usageEventReceipts = sqliteTable(
  "usage_event_receipts",
  {
    sourceEventKey: text("source_event_key").primaryKey(),
    reservationId: text("reservation_id")
      .notNull()
      .references(() => quotaReservations.id, { onDelete: "cascade" }),
    fingerprint: text("fingerprint").notNull(),
    recordedAt: text("recorded_at").notNull(),
  },
  (table) => [
    check(
      "usage_event_receipts_nonempty",
      sql`length(trim(${table.sourceEventKey})) > 0 AND length(trim(${table.fingerprint})) > 0`,
    ),
    index("usage_event_receipts_reservation_idx").on(table.reservationId),
  ],
);

export const usageLedger = sqliteTable(
  "usage_ledger",
  {
    entryId: text("entry_id").primaryKey(),
    sourceEventKey: text("source_event_key").notNull(),
    sourceEventReceiptKey: text("source_event_receipt_key").notNull(),
    reservationId: text("reservation_id")
      .notNull()
      .references(() => quotaReservations.id, { onDelete: "restrict" }),
    organizationId: text("organization_id").notNull(),
    userId: text("user_id"),
    featureId: text("feature_id").notNull(),
    runId: text("run_id").notNull(),
    attemptId: text("attempt_id"),
    providerRequestId: text("provider_request_id"),
    kind: text("kind").notNull(),
    unit: text("unit"),
    quantity: integer("quantity"),
    certainty: text("certainty"),
    providerId: text("provider_id"),
    modelId: text("model_id"),
    nativeCostMicros: integer("native_cost_micros"),
    currency: text("currency"),
    pricingVersion: text("pricing_version"),
    fxVersion: text("fx_version"),
    fxNumeratorJpyMicros: integer("fx_numerator_jpy_micros"),
    fxDenominatorNativeMicros: integer("fx_denominator_native_micros"),
    jpyCostMicros: integer("jpy_cost_micros"),
    occurredAt: text("occurred_at").notNull(),
    reservedPeriodKey: text("reserved_period_key").notNull(),
    recordedAt: text("recorded_at").notNull(),
  },
  (table) => [
    uniqueIndex("usage_ledger_source_event_unique").on(table.sourceEventKey),
    check(
      "usage_ledger_scope_nonempty",
      sql`length(trim(${table.organizationId})) > 0 AND length(trim(${table.featureId})) > 0 AND length(trim(${table.runId})) > 0`,
    ),
    check(
      "usage_ledger_kind_payload",
      sql`(${table.kind} = 'user_credit' AND ${table.unit} IS NOT NULL AND length(trim(${table.unit})) > 0 AND typeof(${table.quantity}) = 'integer' AND ${table.quantity} >= 0 AND ${table.certainty} IS NULL AND ${table.providerId} IS NULL AND ${table.modelId} IS NULL AND ${table.nativeCostMicros} IS NULL AND ${table.currency} IS NULL AND ${table.pricingVersion} IS NULL AND ${table.fxVersion} IS NULL AND ${table.fxNumeratorJpyMicros} IS NULL AND ${table.fxDenominatorNativeMicros} IS NULL AND ${table.jpyCostMicros} IS NULL) OR (${table.kind} = 'provider_cost' AND ${table.unit} IS NULL AND ${table.quantity} IS NULL AND ${table.certainty} = 'confirmed' AND ${table.providerId} IS NOT NULL AND length(trim(${table.providerId})) > 0 AND ${table.modelId} IS NOT NULL AND length(trim(${table.modelId})) > 0 AND typeof(${table.nativeCostMicros}) = 'integer' AND ${table.nativeCostMicros} >= 0 AND ${table.currency} IS NOT NULL AND length(trim(${table.currency})) > 0 AND ${table.pricingVersion} IS NOT NULL AND length(trim(${table.pricingVersion})) > 0 AND ${table.fxVersion} IS NOT NULL AND length(trim(${table.fxVersion})) > 0 AND typeof(${table.fxNumeratorJpyMicros}) = 'integer' AND ${table.fxNumeratorJpyMicros} > 0 AND typeof(${table.fxDenominatorNativeMicros}) = 'integer' AND ${table.fxDenominatorNativeMicros} > 0 AND typeof(${table.jpyCostMicros}) = 'integer' AND ${table.jpyCostMicros} >= 0)`,
    ),
    index("usage_ledger_organization_period_idx").on(
      table.organizationId,
      table.reservedPeriodKey,
    ),
    index("usage_ledger_user_period_idx").on(table.userId, table.reservedPeriodKey),
    index("usage_ledger_feature_period_idx").on(
      table.featureId,
      table.reservedPeriodKey,
    ),
    index("usage_ledger_reservation_idx").on(table.reservationId),
  ],
);

export const usageLedgerQuantities = sqliteTable(
  "usage_ledger_quantities",
  {
    id: text("id").primaryKey(),
    ledgerEntryId: text("ledger_entry_id")
      .notNull()
      .references(() => usageLedger.entryId, { onDelete: "restrict" }),
    lineIndex: integer("line_index").notNull(),
    unitType: text("unit_type").notNull(),
    quantity: integer("quantity").notNull(),
    rateNumeratorNativeMicros: integer("rate_numerator_native_micros").notNull(),
    rateDenominatorUnits: integer("rate_denominator_units").notNull(),
  },
  (table) => [
    uniqueIndex("usage_ledger_quantities_entry_line_unique").on(
      table.ledgerEntryId,
      table.lineIndex,
    ),
    check(
      "usage_ledger_quantities_values",
      sql`typeof(${table.lineIndex}) = 'integer' AND ${table.lineIndex} >= 0 AND length(trim(${table.unitType})) > 0 AND typeof(${table.quantity}) = 'integer' AND ${table.quantity} >= 0 AND typeof(${table.rateNumeratorNativeMicros}) = 'integer' AND ${table.rateNumeratorNativeMicros} >= 0 AND typeof(${table.rateDenominatorUnits}) = 'integer' AND ${table.rateDenominatorUnits} > 0`,
    ),
    index("usage_ledger_quantities_unit_idx").on(table.unitType),
    index("usage_ledger_quantities_entry_idx").on(table.ledgerEntryId),
  ],
);

export const aiRuns = sqliteTable(
  "ai_runs",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id").notNull(),
    userId: text("user_id").notNull(),
    featureId: text("feature_id").notNull(),
    parentRunId: text("parent_run_id"),
    operation: text("operation").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    payloadFingerprint: text("payload_fingerprint").notNull(),
    status: text("status").notNull(),
    settlementStatus: text("settlement_status").notNull(),
    resultReference: text("result_reference"),
    outcomeKind: text("outcome_kind"),
    outcomeCode: text("outcome_code"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    version: integer("version").default(1).notNull(),
  },
  (table) => [
    uniqueIndex("ai_runs_idempotency_unique").on(
      table.organizationId,
      table.userId,
      table.operation,
      table.idempotencyKey,
    ),
    index("ai_runs_organization_updated_idx").on(
      table.organizationId,
      table.updatedAt,
    ),
    index("ai_runs_created_at_idx").on(table.createdAt),
    check(
      "ai_runs_identifiers_nonempty",
      sql`length(trim(${table.id})) > 0 AND length(trim(${table.organizationId})) > 0 AND length(trim(${table.userId})) > 0 AND length(trim(${table.featureId})) > 0 AND length(trim(${table.operation})) > 0 AND length(trim(${table.idempotencyKey})) > 0 AND length(trim(${table.payloadFingerprint})) > 0 AND length(trim(${table.createdAt})) > 0 AND length(trim(${table.updatedAt})) > 0`,
    ),
    check(
      "ai_runs_status",
      sql`${table.status} IN ('queued', 'running', 'streaming', 'succeeded', 'failed', 'cancelled')`,
    ),
    check(
      "ai_runs_settlement_status",
      sql`${table.settlementStatus} IN ('not_started', 'settled', 'reconciliation_pending')`,
    ),
    check(
      "ai_runs_version",
      sql`typeof(${table.version}) = 'integer' AND ${table.version} >= 1`,
    ),
    check(
      "ai_runs_outcome",
      sql`(${table.outcomeKind} IS NULL AND ${table.outcomeCode} IS NULL) OR (${table.outcomeKind} = 'completed' AND ${table.outcomeCode} IS NULL) OR (${table.outcomeKind} = 'cancelled' AND ${table.outcomeCode} IS NULL) OR (${table.outcomeKind} = 'refused' AND ${table.outcomeCode} IN ('unsafe_input', 'policy_refusal', 'provider_refusal')) OR (${table.outcomeKind} = 'empty' AND ${table.outcomeCode} = 'empty_output') OR (${table.outcomeKind} = 'failed' AND ${table.outcomeCode} IN ('schema_invalid', 'required_field_missing', 'constraint_violation', 'missing_citation', 'temporary_failure', 'forbidden', 'invalid_request', 'unsupported_model', 'quota_exhausted', 'provider_permanent_failure', 'fallback_authorization_unknown'))`,
    ),
  ],
);

export const aiRunInputs = sqliteTable(
  "ai_run_inputs",
  {
    runId: text("run_id")
      .primaryKey()
      .references(() => aiRuns.id, { onDelete: "cascade" }),
    organizationId: text("organization_id").notNull(),
    userId: text("user_id").notNull(),
    inputJson: text("input_json").notNull(),
    retentionExpiresAt: text("retention_expires_at").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("ai_run_inputs_organization_retention_idx").on(
      table.organizationId,
      table.retentionExpiresAt,
    ),
    index("ai_run_inputs_organization_run_idx").on(
      table.organizationId,
      table.runId,
    ),
    check(
      "ai_run_inputs_identifiers_nonempty",
      sql`length(trim(${table.runId})) > 0 AND length(trim(${table.organizationId})) > 0 AND length(trim(${table.userId})) > 0 AND length(trim(${table.inputJson})) > 0 AND length(trim(${table.retentionExpiresAt})) > 0 AND length(trim(${table.createdAt})) > 0`,
    ),
  ],
);

export const aiRunHistoryPreferences = sqliteTable(
  "ai_run_history_preferences",
  {
    runId: text("run_id")
      .primaryKey()
      .references(() => aiRuns.id, { onDelete: "cascade" }),
    organizationId: text("organization_id").notNull(),
    userId: text("user_id").notNull(),
    title: text("title"),
    pinnedAt: text("pinned_at"),
    archivedAt: text("archived_at"),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    index("ai_run_history_preferences_owner_idx").on(
      table.organizationId,
      table.userId,
    ),
    check(
      "ai_run_history_preferences_identifiers_nonempty",
      sql`length(trim(${table.runId})) > 0 AND length(trim(${table.organizationId})) > 0 AND length(trim(${table.userId})) > 0`,
    ),
    check(
      "ai_run_history_preferences_title",
      sql`${table.title} IS NULL OR (length(trim(${table.title})) > 0 AND length(${table.title}) <= 80 AND ${table.title} = trim(${table.title}))`,
    ),
    check(
      "ai_run_history_preferences_instants",
      sql`length(${table.updatedAt}) = 24 AND (${table.pinnedAt} IS NULL OR length(${table.pinnedAt}) = 24) AND (${table.archivedAt} IS NULL OR length(${table.archivedAt}) = 24)`,
    ),
  ],
);

export const aiRunResults = sqliteTable(
  "ai_run_results",
  {
    runId: text("run_id").primaryKey().references(() => aiRuns.id, { onDelete: "cascade" }),
    organizationId: text("organization_id").notNull(),
    userId: text("user_id").notNull(),
    resultReference: text("result_reference").notNull(),
    content: text("content").notNull(),
    retentionExpiresAt: text("retention_expires_at").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    index("ai_run_results_organization_retention_idx").on(table.organizationId, table.retentionExpiresAt),
    // 下書き・共有の作成は成果物ID（result_reference）から本文を引くため、全件走査にしない。
    index("ai_run_results_result_reference_idx").on(table.resultReference),
    check(
      "ai_run_results_identifiers",
      sql`length(trim(${table.runId})) > 0 AND length(trim(${table.organizationId})) > 0 AND length(trim(${table.userId})) > 0 AND length(${table.resultReference}) BETWEEN 1 AND 256`,
    ),
    check("ai_run_results_content_size", sql`length(CAST(${table.content} AS BLOB)) <= 262144`),
    check(
      "ai_run_results_retention",
      sql`length(${table.createdAt}) = 24 AND length(${table.retentionExpiresAt}) = 24 AND ${table.retentionExpiresAt} > ${table.createdAt}`,
    ),
  ],
);

export const aiIdempotencyRecords = sqliteTable(
  "ai_idempotency_records",
  {
    organizationId: text("organization_id").notNull(),
    userId: text("user_id").notNull(),
    operation: text("operation").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    payloadFingerprint: text("payload_fingerprint").notNull(),
    regenerationRequestFingerprint: text("regeneration_request_fingerprint"),
    runId: text("run_id")
      .notNull()
      .references(() => aiRuns.id, { onDelete: "cascade" }),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    primaryKey({
      columns: [
        table.organizationId,
        table.userId,
        table.operation,
        table.idempotencyKey,
      ],
    }),
    index("ai_idempotency_principal_key_idx").on(
      table.organizationId,
      table.userId,
      table.operation,
      table.idempotencyKey,
    ),
    check(
      "ai_idempotency_identifiers_nonempty",
      sql`length(trim(${table.organizationId})) > 0 AND length(trim(${table.userId})) > 0 AND length(trim(${table.operation})) > 0 AND length(trim(${table.idempotencyKey})) > 0 AND length(trim(${table.payloadFingerprint})) > 0 AND length(trim(${table.runId})) > 0 AND length(trim(${table.createdAt})) > 0`,
    ),
  ],
);

export const aiAttempts = sqliteTable(
  "ai_attempts",
  {
    id: text("id").primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => aiRuns.id, { onDelete: "cascade" }),
    attemptNumber: integer("attempt_number").notNull(),
    providerId: text("provider_id").notNull(),
    modelId: text("model_id").notNull(),
    status: text("status").notNull(),
    providerRequestId: text("provider_request_id"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("ai_attempts_run_number_unique").on(
      table.runId,
      table.attemptNumber,
    ),
    check(
      "ai_attempts_identifiers_nonempty",
      sql`length(trim(${table.id})) > 0 AND length(trim(${table.runId})) > 0 AND length(trim(${table.providerId})) > 0 AND length(trim(${table.modelId})) > 0 AND length(trim(${table.createdAt})) > 0 AND length(trim(${table.updatedAt})) > 0`,
    ),
    check(
      "ai_attempts_number",
      sql`typeof(${table.attemptNumber}) = 'integer' AND ${table.attemptNumber} >= 1 AND ${table.attemptNumber} <= 2`,
    ),
    check(
      "ai_attempts_status",
      sql`${table.status} IN ('queued', 'running', 'succeeded', 'failed', 'unknown')`,
    ),
  ],
);

export const aiRunEvents = sqliteTable(
  "ai_run_events",
  {
    id: text("id").primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => aiRuns.id, { onDelete: "cascade" }),
    sequence: integer("sequence").notNull(),
    type: text("type").notNull(),
    status: text("status").notNull(),
    payloadJson: text("payload_json").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("ai_run_events_run_sequence_unique").on(
      table.runId,
      table.sequence,
    ),
    check(
      "ai_run_events_identifiers_nonempty",
      sql`length(trim(${table.id})) > 0 AND length(trim(${table.runId})) > 0 AND length(trim(${table.type})) > 0 AND length(trim(${table.status})) > 0 AND length(trim(${table.payloadJson})) > 0 AND length(trim(${table.createdAt})) > 0`,
    ),
    check(
      "ai_run_events_sequence",
      sql`typeof(${table.sequence}) = 'integer' AND ${table.sequence} >= 1`,
    ),
    check(
      "ai_run_events_type",
      sql`${table.type} IN ('accepted', 'status', 'delta', 'artifact', 'completed', 'failed', 'cancelled')`,
    ),
    check(
      "ai_run_events_status",
      sql`${table.status} IN ('queued', 'running', 'streaming', 'succeeded', 'failed', 'cancelled')`,
    ),
  ],
);

export const aiDispatchOutbox = sqliteTable(
  "ai_dispatch_outbox",
  {
    id: text("id").primaryKey(),
    runId: text("run_id")
      .notNull()
      .references(() => aiRuns.id, { onDelete: "cascade" }),
    attemptId: text("attempt_id")
      .notNull()
      .references(() => aiAttempts.id, { onDelete: "cascade" }),
    dispatchKey: text("dispatch_key").notNull(),
    status: text("status").notNull(),
    attemptCount: integer("attempt_count").default(0).notNull(),
    leaseToken: text("lease_token"),
    leaseExpiresAt: text("lease_expires_at"),
    lastErrorCode: text("last_error_code"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (table) => [
    uniqueIndex("ai_dispatch_outbox_key_unique").on(table.dispatchKey),
    uniqueIndex("ai_dispatch_outbox_run_attempt_unique").on(
      table.runId,
      table.attemptId,
    ),
    check(
      "ai_dispatch_outbox_identifiers_nonempty",
      sql`length(trim(${table.id})) > 0 AND length(trim(${table.runId})) > 0 AND length(trim(${table.attemptId})) > 0 AND length(trim(${table.dispatchKey})) > 0 AND length(trim(${table.createdAt})) > 0 AND length(trim(${table.updatedAt})) > 0`,
    ),
    check(
      "ai_dispatch_outbox_status",
      sql`${table.status} IN ('pending', 'leased', 'completed', 'unknown')`,
    ),
    check(
      "ai_dispatch_outbox_attempt_count",
      sql`typeof(${table.attemptCount}) = 'integer' AND ${table.attemptCount} >= 0`,
    ),
    check(
      "ai_dispatch_outbox_lease_group",
      sql`(${table.status} IN ('pending', 'completed', 'unknown') AND ${table.leaseToken} IS NULL AND ${table.leaseExpiresAt} IS NULL) OR (${table.status} = 'leased' AND ${table.leaseToken} IS NOT NULL AND length(trim(${table.leaseToken})) > 0 AND ${table.leaseExpiresAt} IS NOT NULL AND length(trim(${table.leaseExpiresAt})) > 0)`,
    ),
  ],
);

export const aiDispatchTransactionGuards = sqliteTable(
  "ai_dispatch_transaction_guards",
  {
    id: text("id").primaryKey(),
    assertion: integer("assertion").notNull(),
  },
  (table) => [
    check("ai_dispatch_transaction_guards_assertion", sql`${table.assertion} = 1`),
  ],
);

export const privateFiles = sqliteTable(
  "private_files",
  {
    id: text("id").primaryKey(),
    objectKey: text("object_key").notNull(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    ownerUserId: text("owner_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    status: text("status").notNull(),
    extension: text("extension").notNull(),
    contentType: text("content_type").notNull(),
    maxBytes: integer("max_bytes").notNull(),
    uploadExpiresAtMs: integer("upload_expires_at_ms").notNull(),
    retentionExpiresAtMs: integer("retention_expires_at_ms").notNull(),
    objectVersion: text("object_version"),
    objectEtag: text("object_etag"),
    sizeBytes: integer("size_bytes"),
    sha256: text("sha256"),
    revision: integer("revision").default(1).notNull(),
    createdAtMs: integer("created_at_ms").notNull(),
    updatedAtMs: integer("updated_at_ms").notNull(),
    deletedAtMs: integer("deleted_at_ms"),
  },
  (table) => [
    uniqueIndex("private_files_object_key_unique").on(table.objectKey),
    check(
      "private_files_identifiers_nonempty",
      sql`length(trim(${table.id})) > 0 AND length(trim(${table.objectKey})) > 0 AND length(trim(${table.organizationId})) > 0 AND length(trim(${table.ownerUserId})) > 0`,
    ),
    check("private_files_status", sql`${table.status} IN ('pending', 'ready', 'rejected', 'deleted')`),
    check(
      "private_files_png_contract",
      sql`${table.extension} = 'png' AND ${table.contentType} = 'image/png'`,
    ),
    check(
      "private_files_numbers",
      sql`typeof(${table.maxBytes}) = 'integer' AND ${table.maxBytes} > 0 AND ${table.maxBytes} <= 5242880 AND typeof(${table.uploadExpiresAtMs}) = 'integer' AND ${table.uploadExpiresAtMs} >= 0 AND typeof(${table.retentionExpiresAtMs}) = 'integer' AND ${table.retentionExpiresAtMs} > ${table.createdAtMs} AND typeof(${table.revision}) = 'integer' AND ${table.revision} >= 1 AND typeof(${table.createdAtMs}) = 'integer' AND ${table.createdAtMs} >= 0 AND typeof(${table.updatedAtMs}) = 'integer' AND ${table.updatedAtMs} >= ${table.createdAtMs}`,
    ),
    check(
      "private_files_verified_group",
      sql`(${table.status} IN ('pending', 'rejected') AND ${table.objectVersion} IS NULL AND ${table.objectEtag} IS NULL AND ${table.sizeBytes} IS NULL AND ${table.sha256} IS NULL) OR (${table.status} IN ('ready', 'deleted') AND ${table.objectVersion} IS NOT NULL AND length(trim(${table.objectVersion})) > 0 AND ${table.objectEtag} IS NOT NULL AND length(trim(${table.objectEtag})) > 0 AND typeof(${table.sizeBytes}) = 'integer' AND ${table.sizeBytes} > 0 AND ${table.sizeBytes} <= ${table.maxBytes} AND ${table.sha256} IS NOT NULL AND length(${table.sha256}) = 64 AND ${table.sha256} NOT GLOB '*[^0-9a-f]*')`,
    ),
    check(
      "private_files_deleted_group",
      sql`(${table.status} = 'deleted' AND typeof(${table.deletedAtMs}) = 'integer' AND ${table.deletedAtMs} >= ${table.createdAtMs}) OR (${table.status} <> 'deleted' AND ${table.deletedAtMs} IS NULL)`,
    ),
    index("private_files_owner_status_idx").on(
      table.organizationId,
      table.ownerUserId,
      table.status,
    ),
    index("private_files_pending_expiry_idx").on(
      table.status,
      table.uploadExpiresAtMs,
    ),
  ],
);

/** Durable receipt for the user deletion grace window and physical purge. */
export const privateFileDeletionReceipts = sqliteTable(
  "private_file_deletion_receipts",
  {
    id: text("id").primaryKey(),
    fileId: text("file_id").notNull(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    ownerUserId: text("owner_user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    objectKey: text("object_key").notNull(),
    retentionExpiresAtMs: integer("retention_expires_at_ms").notNull(),
    fileRevision: integer("file_revision").notNull(),
    status: text("status").notNull(),
    requestedAtMs: integer("requested_at_ms").notNull(),
    purgeAtMs: integer("purge_at_ms").notNull(),
    cancelledAtMs: integer("cancelled_at_ms"),
    purgedAtMs: integer("purged_at_ms"),
    revision: integer("revision").default(1).notNull(),
    updatedAtMs: integer("updated_at_ms").notNull(),
  },
  (table) => [
    uniqueIndex("private_file_deletion_receipts_file_unique").on(table.fileId),
    index("private_file_deletion_receipts_due_idx").on(
      table.status,
      table.purgeAtMs,
    ),
    check(
      "private_file_deletion_receipts_identifiers",
      sql`length(trim(${table.id})) > 0 AND length(trim(${table.fileId})) > 0 AND length(trim(${table.organizationId})) > 0 AND length(trim(${table.ownerUserId})) > 0 AND length(trim(${table.objectKey})) > 0`,
    ),
    check(
      "private_file_deletion_receipts_status",
      sql`${table.status} IN ('requested', 'purging', 'purge_failed', 'cancelled', 'purged')`,
    ),
    check(
      "private_file_deletion_receipts_state",
      sql`(((${table.status} IN ('requested', 'purging', 'purge_failed')) AND ${table.cancelledAtMs} IS NULL AND ${table.purgedAtMs} IS NULL) OR (${table.status} = 'cancelled' AND typeof(${table.cancelledAtMs}) = 'integer' AND ${table.cancelledAtMs} >= ${table.requestedAtMs} AND ${table.purgedAtMs} IS NULL) OR (${table.status} = 'purged' AND ${table.cancelledAtMs} IS NULL AND typeof(${table.purgedAtMs}) = 'integer' AND ${table.purgedAtMs} >= ${table.requestedAtMs}))`,
    ),
    check(
      "private_file_deletion_receipts_numbers",
      sql`typeof(${table.retentionExpiresAtMs}) = 'integer' AND ${table.retentionExpiresAtMs} >= 0 AND typeof(${table.fileRevision}) = 'integer' AND ${table.fileRevision} >= 1 AND typeof(${table.requestedAtMs}) = 'integer' AND ${table.requestedAtMs} >= 0 AND ${table.retentionExpiresAtMs} > ${table.requestedAtMs} AND typeof(${table.purgeAtMs}) = 'integer' AND ${table.purgeAtMs} > ${table.requestedAtMs} AND ${table.purgeAtMs} <= ${table.retentionExpiresAtMs} AND typeof(${table.revision}) = 'integer' AND ${table.revision} >= 1 AND typeof(${table.updatedAtMs}) = 'integer' AND ${table.updatedAtMs} >= ${table.requestedAtMs}`,
    ),
  ],
);

/** Short-lived D1 assertion visible to the deleted -> ready cancel trigger. */
export const privateFileLifecycleGuards = sqliteTable(
  "private_file_lifecycle_guards",
  {
    id: text("id").primaryKey(),
    fileId: text("file_id").notNull(),
    deletionReceiptId: text("deletion_receipt_id")
      .notNull()
      .references(() => privateFileDeletionReceipts.id, { onDelete: "restrict" }),
    operation: text("operation").notNull(),
    assertion: integer("assertion").notNull(),
  },
  (table) => [
    check(
      "private_file_lifecycle_guards_identifiers",
      sql`length(trim(${table.id})) > 0 AND length(trim(${table.fileId})) > 0 AND length(trim(${table.deletionReceiptId})) > 0`,
    ),
    check(
      "private_file_lifecycle_guards_operation",
      sql`${table.operation} IN ('delete', 'cancel', 'purge')`,
    ),
    check("private_file_lifecycle_guards_assertion", sql`${table.assertion} = 1`),
  ],
);

/** Reserves a file identity before the pending object row is created. */
export const fileInitializeIdempotencyRecords = sqliteTable(
  "file_initialize_idempotency_records",
  {
    organizationId: text("organization_id")
      .notNull()
      .references(() => organization.id, { onDelete: "restrict" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "restrict" }),
    operation: text("operation").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    payloadFingerprint: text("payload_fingerprint").notNull(),
    fileId: text("file_id").notNull(),
    status: text("status").notNull(),
    claimToken: text("claim_token"),
    claimExpiresAtMs: integer("claim_expires_at_ms"),
    responseUploadUrl: text("response_upload_url"),
    responseExpiresAt: text("response_expires_at"),
    revision: integer("revision").default(1).notNull(),
    createdAtMs: integer("created_at_ms").notNull(),
    updatedAtMs: integer("updated_at_ms").notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.organizationId, table.userId, table.operation, table.idempotencyKey] }),
    uniqueIndex("file_initialize_idempotency_file_unique").on(table.fileId),
    index("file_initialize_idempotency_lease_idx").on(table.status, table.claimExpiresAtMs),
    check(
      "file_initialize_idempotency_identifiers",
      sql`length(trim(${table.organizationId})) > 0 AND length(trim(${table.userId})) > 0 AND ${table.operation} = 'initialize' AND length(${table.idempotencyKey}) BETWEEN 1 AND 128 AND length(trim(${table.fileId})) > 0 AND length(${table.payloadFingerprint}) = 64 AND ${table.payloadFingerprint} NOT GLOB '*[^0-9a-f]*'`,
    ),
    check(
      "file_initialize_idempotency_state",
      sql`(${table.status} = 'claimed' AND ${table.claimToken} IS NOT NULL AND length(trim(${table.claimToken})) > 0 AND typeof(${table.claimExpiresAtMs}) = 'integer' AND ${table.claimExpiresAtMs} >= 0 AND ${table.responseUploadUrl} IS NULL AND ${table.responseExpiresAt} IS NULL) OR (${table.status} = 'committed' AND ${table.claimToken} IS NULL AND ${table.claimExpiresAtMs} IS NULL AND ${table.responseUploadUrl} IS NOT NULL AND length(${table.responseUploadUrl}) BETWEEN 1 AND 4096 AND ${table.responseExpiresAt} IS NOT NULL AND length(${table.responseExpiresAt}) = 24)`,
    ),
    check(
      "file_initialize_idempotency_numbers",
      sql`typeof(${table.revision}) = 'integer' AND ${table.revision} >= 1 AND typeof(${table.createdAtMs}) = 'integer' AND ${table.createdAtMs} >= 0 AND typeof(${table.updatedAtMs}) = 'integer' AND ${table.updatedAtMs} >= ${table.createdAtMs}`,
    ),
  ],
);

export const artifacts = sqliteTable("artifacts", {
  id: text("id").primaryKey(),
  runId: text("run_id").notNull().references(() => aiRuns.id, { onDelete: "cascade" }),
  organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "restrict" }),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "restrict" }),
  kind: text("kind").notNull(),
  fileId: text("file_id").references(() => privateFiles.id, { onDelete: "set null" }),
  contentType: text("content_type").notNull(),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  byteLength: integer("byte_length").notNull(),
  retentionExpiresAt: text("retention_expires_at").notNull(),
  createdAt: text("created_at").notNull(),
}, (table) => [
  uniqueIndex("artifacts_run_unique").on(table.runId),
  uniqueIndex("artifacts_file_unique").on(table.fileId),
  check("artifacts_image_contract", sql`${table.kind} = 'image' AND ${table.contentType} = 'image/png' AND ${table.width} = 1024 AND ${table.height} = 1024 AND ${table.byteLength} > 0 AND ${table.byteLength} <= 5242880`),
  check("artifacts_retention", sql`${table.retentionExpiresAt} > ${table.createdAt}`),
]);


export const aiGeneratedImageStaging = sqliteTable("ai_generated_image_staging", {
  runId: text("run_id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  userId: text("user_id").notNull(),
  objectKey: text("object_key").notNull(),
  sha256: text("sha256").notNull(),
  byteLength: integer("byte_length").notNull(),
  retentionExpiresAt: text("retention_expires_at").notNull(),
  status: text("status").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("ai_generated_image_staging_key_unique").on(table.objectKey),
  index("ai_generated_image_staging_cleanup_idx").on(table.retentionExpiresAt, table.runId),
  check("ai_generated_image_staging_status", sql`${table.status} IN ('staging', 'published', 'purging', 'purged')`),
  check("ai_generated_image_staging_metadata", sql`length(trim(${table.runId})) > 0 AND length(trim(${table.organizationId})) > 0 AND length(trim(${table.userId})) > 0 AND length(trim(${table.objectKey})) > 0 AND length(${table.sha256}) = 64 AND ${table.sha256} NOT GLOB '*[^0-9a-f]*' AND typeof(${table.byteLength}) = 'integer' AND ${table.byteLength} BETWEEN 1 AND 5242880 AND ${table.retentionExpiresAt} > ${table.createdAt}`),
]);

export const drafts = sqliteTable("drafts", {
  id: text("id").primaryKey(),
  runId: text("run_id").notNull().references(() => aiRuns.id, { onDelete: "cascade" }),
  organizationId: text("organization_id").notNull(),
  userId: text("user_id").notNull(),
  artifactId: text("artifact_id").notNull(),
  featureId: text("feature_id").notNull(),
  revision: integer("revision").notNull().default(1),
  lastVersion: integer("last_version").notNull().default(0),
  text: text("text").notNull(),
  retentionExpiresAt: text("retention_expires_at").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  uniqueIndex("drafts_run_unique").on(table.runId),
  uniqueIndex("drafts_owner_artifact_unique").on(table.organizationId, table.userId, table.artifactId),
  check("drafts_feature", sql`${table.featureId} IN (${TEXT_FEATURE_ID_LIST})`),
  check("drafts_revision", sql`typeof(${table.revision}) = 'integer' AND ${table.revision} >= 1 AND typeof(${table.lastVersion}) = 'integer' AND ${table.lastVersion} >= 0`),
  check("drafts_text_size", sql`length(CAST(${table.text} AS BLOB)) <= 262144`),
  check("drafts_retention", sql`${table.retentionExpiresAt} > ${table.createdAt} AND ${table.updatedAt} >= ${table.createdAt}`),
]);

export const artifactVersions = sqliteTable("artifact_versions", {
  draftId: text("draft_id").notNull().references(() => drafts.id, { onDelete: "cascade" }),
  version: integer("version").notNull(),
  text: text("text").notNull(),
  savedBy: text("saved_by").notNull(),
  savedAt: text("saved_at").notNull(),
}, (table) => [
  primaryKey({ columns: [table.draftId, table.version] }),
  check("artifact_versions_version", sql`typeof(${table.version}) = 'integer' AND ${table.version} >= 1`),
  check("artifact_versions_text_size", sql`length(CAST(${table.text} AS BLOB)) <= 262144`),
]);

export const sharedArtifacts = sqliteTable("shared_artifacts", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull(),
  authorUserId: text("author_user_id").references(() => user.id, { onDelete: "set null" }),
  authorMemberId: text("author_member_id").notNull(),
  featureId: text("feature_id").notNull(),
  visibility: text("visibility").notNull(),
  status: text("status").notNull().default("active"),
  text: text("text").notNull(),
  createdAt: text("created_at").notNull(),
  retentionExpiresAt: text("retention_expires_at").notNull(),
  revokedAt: text("revoked_at"),
  deleteAfter: text("delete_after"),
}, (table) => [
  index("shared_artifacts_organization_created_idx").on(table.organizationId, table.createdAt, table.id),
  index("shared_artifacts_retention_idx").on(table.retentionExpiresAt, table.id),
  check("shared_artifacts_feature", sql`${table.featureId} IN (${TEXT_FEATURE_ID_LIST})`),
  check("shared_artifacts_visibility", sql`${table.visibility} IN ('organization', 'administrators')`),
  check("shared_artifacts_status", sql`${table.status} IN ('active', 'revoked', 'deleted')`),
  check("shared_artifacts_text_size", sql`length(CAST(${table.text} AS BLOB)) <= 262144`),
  check("shared_artifacts_retention", sql`${table.retentionExpiresAt} > ${table.createdAt}`),
  check("shared_artifacts_revocation", sql`(${table.status} = 'active' AND ${table.revokedAt} IS NULL AND ${table.deleteAfter} IS NULL) OR (${table.status} IN ('revoked', 'deleted') AND ${table.revokedAt} IS NOT NULL AND ${table.deleteAfter} > ${table.revokedAt})`),
]);

export const contentIdempotencyRecords = sqliteTable("content_idempotency_records", {
  organizationId: text("organization_id").notNull(),
  userId: text("user_id").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  payloadFingerprint: text("payload_fingerprint").notNull(),
  responseJson: text("response_json").notNull(),
  responseStatus: integer("response_status").notNull(),
  createdAt: text("created_at").notNull(),
  retentionExpiresAt: text("retention_expires_at").notNull(),
}, (table) => [
  primaryKey({ columns: [table.organizationId, table.userId, table.idempotencyKey] }),
  check("content_idempotency_key", sql`length(${table.idempotencyKey}) BETWEEN 16 AND 128`),
  check("content_idempotency_fingerprint", sql`length(${table.payloadFingerprint}) = 64`),
  check("content_idempotency_response", sql`${table.responseStatus} IN (200, 201) AND json_valid(${table.responseJson}) AND json_type(${table.responseJson}, '$.text') IS NULL AND json_type(${table.responseJson}, '$.content') IS NULL`),
  check("content_idempotency_retention", sql`${table.retentionExpiresAt} > ${table.createdAt}`),
]);

export const contentTransactionGuards = sqliteTable("content_transaction_guards", {
  id: text("id").primaryKey(),
  assertion: integer("assertion").notNull(),
}, (table) => [check("content_transaction_guards_assertion", sql`${table.assertion} = 1`)]);

export const consentRecords = sqliteTable("consent_records", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  purpose: text("purpose").notNull(),
  resourceScope: text("resource_scope").notNull(),
  consentVersion: text("consent_version").notNull(),
  recordedAtMs: integer("recorded_at_ms").notNull(),
  withdrawnAtMs: integer("withdrawn_at_ms"),
}, (table) => [
  index("consent_records_user_idx").on(table.userId, table.purpose, table.resourceScope),
  uniqueIndex("consent_records_active_unique")
    .on(table.userId, table.purpose, table.resourceScope, table.consentVersion)
    .where(sql`${table.withdrawnAtMs} IS NULL`),
  check("consent_records_purpose", sql`${table.purpose} IN ('terms_privacy', 'child_photo', 'recording', 'quality_improvement', 'support_view', 'external_ai')`),
  check("consent_records_scope", sql`length(${table.resourceScope}) BETWEEN 1 AND 128`),
  check("consent_records_version", sql`length(${table.consentVersion}) BETWEEN 1 AND 64`),
  check("consent_records_timestamps", sql`typeof(${table.recordedAtMs}) = 'integer' AND ${table.recordedAtMs} >= 0 AND (${table.withdrawnAtMs} IS NULL OR (typeof(${table.withdrawnAtMs}) = 'integer' AND ${table.withdrawnAtMs} >= ${table.recordedAtMs}))`),
]);

export const organizationRetentionPolicies = sqliteTable("organization_retention_policies", {
  organizationId: text("organization_id").primaryKey().references(() => organization.id, { onDelete: "cascade" }),
  conversationDays: integer("conversation_days").notNull(),
  pendingDays: integer("pending_days"),
  pendingEffectiveAt: text("pending_effective_at"),
  pendingRequestedAt: text("pending_requested_at"),
  pendingRequestedByUserId: text("pending_requested_by_user_id"),
  version: integer("version").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  check("organization_retention_policies_days", sql`${table.conversationDays} IN (30, 90, 180, 365, 730)`),
  check("organization_retention_policies_version", sql`typeof(${table.version}) = 'integer' AND ${table.version} >= 1 AND length(${table.updatedAt}) = 24`),
  check(
    "organization_retention_policies_pending",
    sql`(${table.pendingDays} IS NULL AND ${table.pendingEffectiveAt} IS NULL AND ${table.pendingRequestedAt} IS NULL AND ${table.pendingRequestedByUserId} IS NULL) OR (${table.pendingDays} IN (30, 90, 180, 365, 730) AND ${table.pendingDays} <> ${table.conversationDays} AND length(${table.pendingEffectiveAt}) = 24 AND length(${table.pendingRequestedAt}) = 24 AND ${table.pendingEffectiveAt} > ${table.pendingRequestedAt} AND length(trim(${table.pendingRequestedByUserId})) > 0)`,
  ),
]);

export const exportJobs = sqliteTable("export_jobs", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  memberId: text("member_id").notNull(),
  membershipStateVersion: integer("membership_state_version").notNull(),
  scope: text("scope").notNull(),
  format: text("format").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  payloadFingerprint: text("payload_fingerprint").notNull(),
  createdAt: text("created_at").notNull(),
  expiresAt: text("expires_at").notNull(),
}, (table) => [
  uniqueIndex("export_jobs_idempotency_unique").on(table.userId, table.idempotencyKey),
  index("export_jobs_user_expires_idx").on(table.userId, table.expiresAt),
  check("export_jobs_scope", sql`${table.scope} IN ('own_history', 'organization_management')`),
  check("export_jobs_format", sql`${table.format} IN ('json', 'markdown')`),
  check("export_jobs_identifiers", sql`length(trim(${table.memberId})) > 0 AND ${table.membershipStateVersion} >= 0 AND length(${table.idempotencyKey}) BETWEEN 16 AND 128 AND length(${table.payloadFingerprint}) = 64`),
  check("export_jobs_expiry", sql`length(${table.createdAt}) = 24 AND length(${table.expiresAt}) = 24 AND ${table.expiresAt} > ${table.createdAt}`),
]);

export const twoFactorUsedCodes = sqliteTable("two_factor_used_codes", {
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  codeDigest: text("code_digest").notNull(),
  expiresAtMs: integer("expires_at_ms").notNull(),
}, (table) => [
  primaryKey({ columns: [table.userId, table.codeDigest] }),
  check("two_factor_used_codes_digest", sql`length(${table.codeDigest}) = 64`),
  check("two_factor_used_codes_expiry", sql`typeof(${table.expiresAtMs}) = 'integer' AND ${table.expiresAtMs} > 0`),
]);

export const platformOperators = sqliteTable("platform_operators", {
  userId: text("user_id").primaryKey().references(() => user.id, { onDelete: "cascade" }),
  createdAtMs: integer("created_at_ms").notNull(),
}, (table) => [
  check("platform_operators_created_at_ms", sql`typeof(${table.createdAtMs}) = 'integer' AND ${table.createdAtMs} >= 0`),
]);

export const operatorAuditLogs = sqliteTable("operator_audit_logs", {
  id: text("id").primaryKey(),
  operatorUserId: text("operator_user_id").notNull(),
  action: text("action").notNull(),
  targetType: text("target_type"),
  targetId: text("target_id"),
  featureId: text("feature_id"),
  reason: text("reason"),
  quotaGrantId: text("quota_grant_id"),
  quotaUserCredits: integer("quota_user_credits"),
  quotaExpiresAtMs: integer("quota_expires_at_ms"),
  supportGrantId: text("support_grant_id"),
  createdAtMs: integer("created_at_ms").notNull(),
}, (table) => [
  index("operator_audit_logs_created_at_idx").on(table.createdAtMs),
  check("operator_audit_logs_operator_user_id_nonempty", sql`length(trim(${table.operatorUserId})) > 0`),
  check(
    "operator_audit_logs_action_target",
    sql`(${table.action} IN ('ops.overview.view', 'ops.organization_application.list', 'ops.support_access_grant.list') AND ${table.targetType} IS NULL AND ${table.targetId} IS NULL AND ${table.featureId} IS NULL AND ${table.reason} IS NULL AND ${table.quotaGrantId} IS NULL AND ${table.quotaUserCredits} IS NULL AND ${table.quotaExpiresAtMs} IS NULL) OR (${table.action} IN ('ops.organization_application.approve', 'ops.organization_application.reject') AND ${table.targetType} = 'organization_application' AND length(trim(${table.targetId})) > 0 AND ${table.featureId} IS NULL AND ${table.reason} IS NULL AND ${table.quotaGrantId} IS NULL AND ${table.quotaUserCredits} IS NULL AND ${table.quotaExpiresAtMs} IS NULL) OR (${table.action} = 'ops.support_access_grant.view' AND ${table.targetType} IS NOT NULL AND ${table.targetType} IN (${SUPPORT_RESOURCE_TYPE_LIST}) AND ${table.targetId} IS NOT NULL AND length(trim(${table.targetId})) > 0 AND ${table.featureId} IS NULL AND ${table.reason} IS NULL AND ${table.quotaGrantId} IS NULL AND ${table.quotaUserCredits} IS NULL AND ${table.quotaExpiresAtMs} IS NULL) OR (${table.action} IN ('ops.organization_feature.suspend', 'ops.organization_feature.resume', 'ops.organization_quota_grant.create', 'ops.organization_quota_grant.revoke') AND ${table.targetType} = 'organization_feature' AND ${table.targetId} IS NOT NULL AND length(trim(${table.targetId})) > 0 AND ${table.featureId} IS NOT NULL AND ${table.featureId} IN (${FEATURE_ID_LIST}) AND ${table.reason} IS NOT NULL AND length(trim(${table.reason})) > 0 AND ${table.reason} = trim(${table.reason}) AND length(${table.reason}) <= 500 AND ((${table.action} IN ('ops.organization_feature.suspend', 'ops.organization_feature.resume') AND ${table.quotaGrantId} IS NULL AND ${table.quotaUserCredits} IS NULL AND ${table.quotaExpiresAtMs} IS NULL) OR (${table.action} IN ('ops.organization_quota_grant.create', 'ops.organization_quota_grant.revoke') AND ${table.quotaGrantId} IS NOT NULL AND length(trim(${table.quotaGrantId})) > 0 AND ${table.quotaUserCredits} IS NOT NULL AND typeof(${table.quotaUserCredits}) = 'integer' AND ${table.quotaUserCredits} BETWEEN 1 AND 1000 AND ${table.quotaExpiresAtMs} IS NOT NULL AND typeof(${table.quotaExpiresAtMs}) = 'integer' AND ${table.quotaExpiresAtMs} > 0)))`,
  ),
  check("operator_audit_logs_support_grant", sql`(${table.supportGrantId} IS NOT NULL) = (${table.action} = 'ops.support_access_grant.view') AND (${table.supportGrantId} IS NULL OR length(trim(${table.supportGrantId})) > 0)`),
  check("operator_audit_logs_created_at_ms", sql`typeof(${table.createdAtMs}) = 'integer' AND ${table.createdAtMs} >= 0`),
]);

export const userPreferences = sqliteTable("user_preferences", {
  userId: text("user_id").primaryKey().references(() => user.id, { onDelete: "cascade" }),
  homeFavoriteAppIds: text("home_favorite_app_ids").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (table) => [
  check("user_preferences_home_favorites_json", sql`json_valid(${table.homeFavoriteAppIds}) AND json_type(${table.homeFavoriteAppIds}) = 'array'`),
  check("user_preferences_updated_at", sql`length(${table.updatedAt}) = 24`),
]);

export const organizationApplications = sqliteTable("organization_applications", {
  id: text("id").primaryKey(),
  applicantUserId: text("applicant_user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  idempotencyKey: text("idempotency_key").notNull(),
  payloadHash: text("payload_hash").notNull(),
  organizationName: text("organization_name").notNull(),
  prefecture: text("prefecture").notNull(),
  applicantRole: text("applicant_role").notNull(),
  contactEmail: text("contact_email").notNull(),
  status: text("status").notNull(),
  rejectionReason: text("rejection_reason"),
  organizationId: text("organization_id").references(() => organization.id, { onDelete: "restrict" }),
  decidedByUserId: text("decided_by_user_id"),
  decidedAtMs: integer("decided_at_ms"),
  createdAtMs: integer("created_at_ms").notNull(),
}, (table) => [
  uniqueIndex("organization_applications_applicant_key_unique").on(table.applicantUserId, table.idempotencyKey),
  uniqueIndex("organization_applications_one_pending_unique").on(table.applicantUserId).where(sql`${table.status} = 'pending'`),
  index("organization_applications_applicant_created_idx").on(table.applicantUserId, table.createdAtMs),
  index("organization_applications_status_created_idx").on(table.status, table.createdAtMs),
  check("organization_applications_text_nonempty", sql`length(trim(${table.organizationName})) > 0 AND length(trim(${table.prefecture})) > 0 AND length(trim(${table.applicantRole})) > 0 AND length(trim(${table.contactEmail})) > 0 AND length(${table.payloadHash}) = 64`),
  check(
    "organization_applications_decision",
    sql`(${table.status} = 'pending' AND ${table.organizationId} IS NULL AND ${table.rejectionReason} IS NULL AND ${table.decidedByUserId} IS NULL AND ${table.decidedAtMs} IS NULL)
      OR (${table.status} = 'approved' AND ${table.organizationId} IS NOT NULL AND ${table.rejectionReason} IS NULL AND ${table.decidedByUserId} IS NOT NULL AND ${table.decidedAtMs} IS NOT NULL)
      OR (${table.status} = 'rejected' AND length(trim(${table.rejectionReason})) > 0 AND ${table.organizationId} IS NULL AND ${table.decidedByUserId} IS NOT NULL AND ${table.decidedAtMs} IS NOT NULL)`,
  ),
  check("organization_applications_created_at_ms", sql`typeof(${table.createdAtMs}) = 'integer' AND ${table.createdAtMs} >= 0`),
]);

export const organizationFeatureSuspensions = sqliteTable("organization_feature_suspensions", {
  organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
  featureId: text("feature_id").notNull(),
  reason: text("reason").notNull(),
  suspendedByUserId: text("suspended_by_user_id").notNull(),
  suspendedAtMs: integer("suspended_at_ms").notNull(),
}, (table) => [
  primaryKey({ columns: [table.organizationId, table.featureId] }),
  check("organization_feature_suspensions_feature", sql`${table.featureId} IN (${FEATURE_ID_LIST})`),
  check("organization_feature_suspensions_reason", sql`length(trim(${table.reason})) > 0 AND ${table.reason} = trim(${table.reason}) AND length(${table.reason}) <= 500`),
  check("organization_feature_suspensions_suspended_by_nonempty", sql`length(trim(${table.suspendedByUserId})) > 0`),
  check("organization_feature_suspensions_suspended_at_ms", sql`typeof(${table.suspendedAtMs}) = 'integer' AND ${table.suspendedAtMs} >= 0`),
]);

export const organizationQuotaGrants = sqliteTable("organization_quota_grants", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
  featureId: text("feature_id").notNull(),
  userCredits: integer("user_credits").notNull(),
  reason: text("reason").notNull(),
  grantedByUserId: text("granted_by_user_id").notNull(),
  grantedAtMs: integer("granted_at_ms").notNull(),
  expiresAtMs: integer("expires_at_ms").notNull(),
  revokedByUserId: text("revoked_by_user_id"),
  revokedAtMs: integer("revoked_at_ms"),
  revocationReason: text("revocation_reason"),
}, (table) => [
  index("organization_quota_grants_scope_expiry_idx").on(table.organizationId, table.featureId, table.expiresAtMs),
  check("organization_quota_grants_id_nonempty", sql`length(trim(${table.id})) > 0`),
  check("organization_quota_grants_feature", sql`${table.featureId} IN (${FEATURE_ID_LIST})`),
  check("organization_quota_grants_user_credits", sql`typeof(${table.userCredits}) = 'integer' AND ${table.userCredits} BETWEEN 1 AND 1000`),
  check("organization_quota_grants_reason", sql`length(trim(${table.reason})) > 0 AND ${table.reason} = trim(${table.reason}) AND length(${table.reason}) <= 500`),
  check("organization_quota_grants_granted_by_nonempty", sql`length(trim(${table.grantedByUserId})) > 0`),
  check("organization_quota_grants_period", sql`typeof(${table.grantedAtMs}) = 'integer' AND ${table.grantedAtMs} >= 0 AND typeof(${table.expiresAtMs}) = 'integer' AND ${table.expiresAtMs} > ${table.grantedAtMs}`),
  check("organization_quota_grants_revocation", sql`(${table.revokedByUserId} IS NULL AND ${table.revokedAtMs} IS NULL AND ${table.revocationReason} IS NULL) OR (${table.revokedByUserId} IS NOT NULL AND length(trim(${table.revokedByUserId})) > 0 AND ${table.revokedAtMs} IS NOT NULL AND typeof(${table.revokedAtMs}) = 'integer' AND ${table.revokedAtMs} >= ${table.grantedAtMs} AND ${table.revokedAtMs} < ${table.expiresAtMs} AND ${table.revocationReason} IS NOT NULL AND length(trim(${table.revocationReason})) > 0 AND ${table.revocationReason} = trim(${table.revocationReason}) AND length(${table.revocationReason}) <= 500)`),
]);

export const supportAccessGrants = sqliteTable("support_access_grants", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
  grantorUserId: text("grantor_user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  grantorMemberId: text("grantor_member_id").notNull(),
  operatorUserId: text("operator_user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  consentId: text("consent_id").notNull().references(() => consentRecords.id, { onDelete: "cascade" }),
  resourceType: text("resource_type").notNull(),
  reason: text("reason"),
  idempotencyKey: text("idempotency_key").notNull(),
  grantedAtMs: integer("granted_at_ms").notNull(),
  expiresAtMs: integer("expires_at_ms").notNull(),
}, (table) => [
  uniqueIndex("support_access_grants_idempotency_unique").on(table.grantorUserId, table.idempotencyKey),
  uniqueIndex("support_access_grants_consent_unique").on(table.consentId),
  index("support_access_grants_operator_expiry_idx").on(table.operatorUserId, table.expiresAtMs),
  index("support_access_grants_organization_expiry_idx").on(table.organizationId, table.expiresAtMs),
  index("support_access_grants_reason_expiry_idx").on(table.expiresAtMs).where(sql`${table.reason} IS NOT NULL`),
  check("support_access_grants_identifiers", sql`length(trim(${table.id})) > 0 AND length(trim(${table.grantorMemberId})) > 0 AND length(${table.idempotencyKey}) BETWEEN 16 AND 128`),
  check("support_access_grants_resource_type", sql`${table.resourceType} IN (${SUPPORT_RESOURCE_TYPE_LIST})`),
  check("support_access_grants_reason", sql`${table.reason} IS NULL OR (length(trim(${table.reason})) > 0 AND ${table.reason} = trim(${table.reason}) AND length(${table.reason}) <= 500)`),
  check("support_access_grants_period", sql`typeof(${table.grantedAtMs}) = 'integer' AND ${table.grantedAtMs} >= 0 AND typeof(${table.expiresAtMs}) = 'integer' AND ${table.expiresAtMs} > ${table.grantedAtMs} AND ${table.expiresAtMs} <= ${table.grantedAtMs} + 604800000`),
]);

export const supportAccessGrantResources = sqliteTable("support_access_grant_resources", {
  grantId: text("grant_id").notNull().references(() => supportAccessGrants.id, { onDelete: "cascade" }),
  resourceId: text("resource_id").notNull(),
}, (table) => [
  primaryKey({ columns: [table.grantId, table.resourceId] }),
  check("support_access_grant_resources_id", sql`length(${table.resourceId}) BETWEEN 1 AND 128`),
]);

export const feedbackSubmissions = sqliteTable("feedback_submissions", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => user.id, { onDelete: "cascade" }),
  organizationId: text("organization_id").notNull(),
  runId: text("run_id").notNull(),
  rating: integer("rating").notNull(),
  consentId: text("consent_id").references(() => consentRecords.id, { onDelete: "cascade" }),
  snapshotContent: text("snapshot_content"),
  snapshotExpiresAtMs: integer("snapshot_expires_at_ms"),
  createdAtMs: integer("created_at_ms").notNull(),
  updatedAtMs: integer("updated_at_ms").notNull(),
}, (table) => [
  uniqueIndex("feedback_submissions_user_run_unique").on(table.userId, table.runId),
  index("feedback_submissions_consent_idx").on(table.consentId),
  index("feedback_submissions_snapshot_expiry_idx").on(table.snapshotExpiresAtMs).where(sql`${table.snapshotExpiresAtMs} IS NOT NULL`),
  check("feedback_submissions_identifiers", sql`length(trim(${table.id})) > 0 AND length(trim(${table.organizationId})) > 0 AND length(${table.runId}) BETWEEN 1 AND 128`),
  check("feedback_submissions_rating", sql`typeof(${table.rating}) = 'integer' AND ${table.rating} IN (-1, 1)`),
  check("feedback_submissions_consent", sql`(${table.consentId} IS NULL OR ${table.rating} = -1) AND (${table.snapshotContent} IS NULL OR ${table.consentId} IS NOT NULL)`),
  check("feedback_submissions_snapshot_size", sql`${table.snapshotContent} IS NULL OR length(CAST(${table.snapshotContent} AS BLOB)) BETWEEN 1 AND 262144`),
  check("feedback_submissions_snapshot_expiry", sql`(${table.snapshotContent} IS NULL AND ${table.snapshotExpiresAtMs} IS NULL) OR (${table.snapshotContent} IS NOT NULL AND ${table.snapshotExpiresAtMs} IS NOT NULL AND typeof(${table.snapshotExpiresAtMs}) = 'integer' AND ${table.snapshotExpiresAtMs} > ${table.updatedAtMs})`),
  check("feedback_submissions_timestamps", sql`typeof(${table.createdAtMs}) = 'integer' AND ${table.createdAtMs} >= 0 AND typeof(${table.updatedAtMs}) = 'integer' AND ${table.updatedAtMs} >= ${table.createdAtMs}`),
]);

export const deletionJobs = sqliteTable("deletion_jobs", {
  id: text("id").primaryKey(),
  scope: text("scope").notNull(),
  userId: text("user_id").notNull(),
  idempotencyKey: text("idempotency_key").notNull(),
  status: text("status").notNull(),
  requestedAtMs: integer("requested_at_ms").notNull(),
  purgeAtMs: integer("purge_at_ms").notNull(),
  cancelledAtMs: integer("cancelled_at_ms"),
  purgedAtMs: integer("purged_at_ms"),
  lastPurgeAttemptAtMs: integer("last_purge_attempt_at_ms"),
}, (table) => [
  uniqueIndex("deletion_jobs_idempotency_unique").on(table.userId, table.idempotencyKey),
  uniqueIndex("deletion_jobs_pending_account_unique").on(table.userId).where(sql`${table.scope} = 'account' AND ${table.status} = 'pending'`),
  index("deletion_jobs_due_idx").on(table.status, table.purgeAtMs),
  check("deletion_jobs_last_purge_attempt", sql`${table.lastPurgeAttemptAtMs} IS NULL OR (typeof(${table.lastPurgeAttemptAtMs}) = 'integer' AND ${table.lastPurgeAttemptAtMs} >= ${table.purgeAtMs})`),
  check("deletion_jobs_identifiers", sql`length(trim(${table.id})) > 0 AND length(trim(${table.userId})) > 0 AND length(${table.idempotencyKey}) BETWEEN 16 AND 128`),
  check("deletion_jobs_scope", sql`${table.scope} IN ('account')`),
  check("deletion_jobs_status", sql`${table.status} IN ('pending', 'cancelled', 'purged')`),
  check("deletion_jobs_window", sql`typeof(${table.requestedAtMs}) = 'integer' AND ${table.requestedAtMs} >= 0 AND typeof(${table.purgeAtMs}) = 'integer' AND ${table.purgeAtMs} > ${table.requestedAtMs}`),
  check("deletion_jobs_state", sql`(${table.status} = 'pending' AND ${table.cancelledAtMs} IS NULL AND ${table.purgedAtMs} IS NULL) OR (${table.status} = 'cancelled' AND typeof(${table.cancelledAtMs}) = 'integer' AND ${table.cancelledAtMs} >= ${table.requestedAtMs} AND ${table.cancelledAtMs} < ${table.purgeAtMs} AND ${table.purgedAtMs} IS NULL) OR (${table.status} = 'purged' AND ${table.cancelledAtMs} IS NULL AND typeof(${table.purgedAtMs}) = 'integer' AND ${table.purgedAtMs} >= ${table.purgeAtMs})`),
]);

export const deletionTombstones = sqliteTable("deletion_tombstones", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id"),
  userId: text("user_id").notNull(),
  resourceType: text("resource_type").notNull(),
  resourceId: text("resource_id").notNull(),
  cause: text("cause").notNull(),
  requestedAt: text("requested_at").notNull(),
  cancellationDeadline: text("cancellation_deadline"),
  purgeDueAt: text("purge_due_at").notNull(),
  d1CompletedAt: text("d1_completed_at"),
  backupExpiresAt: text("backup_expires_at"),
  jobId: text("job_id").references(() => deletionJobs.id, { onDelete: "restrict" }),
}, (table) => [
  uniqueIndex("deletion_tombstones_resource_cause_unique").on(table.resourceType, table.resourceId, table.cause),
  check("deletion_tombstones_kind", sql`(
    ${table.resourceType} = 'account' AND ${table.cause} = 'user_request'
    AND ${table.organizationId} IS NULL AND ${table.jobId} IS NOT NULL
    AND ${table.resourceId} = ${table.userId} AND ${table.cancellationDeadline} IS NOT NULL
  ) OR (
    ${table.resourceType} = 'ai_run_input' AND ${table.cause} = 'retention_expired'
    AND ${table.organizationId} IS NOT NULL AND ${table.jobId} IS NULL AND ${table.cancellationDeadline} IS NULL
  )`),
  check("deletion_tombstones_identity", sql`length(trim(${table.id})) > 0 AND length(trim(${table.userId})) > 0 AND length(trim(${table.resourceId})) > 0`),
]);

export const artifactUsageEvents = sqliteTable("artifact_usage_events", {
  organizationId: text("organization_id").notNull(),
  artifactId: text("artifact_id").notNull(),
  event: text("event").notNull(),
  featureId: text("feature_id").notNull(),
  occurredAtMs: integer("occurred_at_ms").notNull(),
}, (table) => [
  primaryKey({ columns: [table.organizationId, table.artifactId, table.event] }),
  index("artifact_usage_events_event_occurred_idx").on(table.event, table.occurredAtMs),
  check("artifact_usage_events_event", sql`${table.event} IN ('generated', 'copy', 'save', 'share')`),
  check("artifact_usage_events_identifiers", sql`length(trim(${table.organizationId})) > 0 AND length(${table.artifactId}) BETWEEN 1 AND 256 AND length(trim(${table.featureId})) > 0`),
  check("artifact_usage_events_occurred_at_ms", sql`typeof(${table.occurredAtMs}) = 'integer' AND ${table.occurredAtMs} >= 0`),
]);

export const clientErrorCounts = sqliteTable("client_error_counts", {
  dayStartMs: integer("day_start_ms").notNull(),
  source: text("source").notNull(),
  kind: text("kind").notNull(),
  screen: text("screen").notNull(),
  count: integer("count").notNull(),
}, (table) => [
  primaryKey({ columns: [table.dayStartMs, table.source, table.kind, table.screen] }),
  check("client_error_counts_day_start_ms", sql`typeof(${table.dayStartMs}) = 'integer' AND ${table.dayStartMs} >= 0`),
  check("client_error_counts_source", sql`${table.source} IN ('render', 'window_error', 'unhandled_rejection')`),
  check("client_error_counts_kind", sql`length(${table.kind}) BETWEEN 1 AND 32 AND ${table.kind} NOT GLOB '*[^A-Za-z_]*'`),
  check("client_error_counts_screen", sql`length(${table.screen}) BETWEEN 1 AND 32 AND ${table.screen} NOT GLOB '*[^a-z-]*'`),
  check("client_error_counts_count", sql`typeof(${table.count}) = 'integer' AND ${table.count} >= 1`),
]);

export const clientErrorReportLimits = sqliteTable("client_error_report_limits", {
  reporterHash: text("reporter_hash").primaryKey(),
  windowStartMs: integer("window_start_ms").notNull(),
  requestCount: integer("request_count").notNull(),
}, (table) => [
  index("client_error_report_limits_window_start_idx").on(table.windowStartMs),
  check("client_error_report_limits_reporter_hash", sql`length(${table.reporterHash}) = 64 AND ${table.reporterHash} NOT GLOB '*[^0-9a-f]*'`),
  check("client_error_report_limits_window_start_ms", sql`typeof(${table.windowStartMs}) = 'integer' AND ${table.windowStartMs} >= 0`),
  check("client_error_report_limits_request_count", sql`typeof(${table.requestCount}) = 'integer' AND ${table.requestCount} >= 1`),
]);

export const organizationAiCredentials = sqliteTable("organization_ai_credentials", {
  id: text("id").primaryKey(),
  organizationId: text("organization_id").notNull().references(() => organization.id, { onDelete: "cascade" }),
  provider: text("provider").notNull(),
  ciphertext: text("ciphertext").notNull(),
  iv: text("iv").notNull(),
  keyVersion: integer("key_version").notNull(),
  status: text("status").notNull(),
  stateVersion: integer("state_version").notNull(),
  registeredByUserId: text("registered_by_user_id").references(() => user.id, { onDelete: "set null" }),
  registeredAtMs: integer("registered_at_ms").notNull(),
  confirmedAtMs: integer("confirmed_at_ms").notNull(),
  paidKeyConfirmedAtMs: integer("paid_key_confirmed_at_ms"),
  lastFailureKind: text("last_failure_kind"),
  lastFailureAtMs: integer("last_failure_at_ms"),
  permissionCheckedAtMs: integer("permission_checked_at_ms"),
}, (table) => [
  uniqueIndex("organization_ai_credentials_organization_provider_unique").on(table.organizationId, table.provider),
  index("organization_ai_credentials_key_version_idx").on(table.keyVersion),
  index("organization_ai_credentials_registered_by_idx").on(table.registeredByUserId),
  check("organization_ai_credentials_id_nonempty", sql`length(trim(${table.id})) > 0`),
  check("organization_ai_credentials_provider", sql`${table.provider} IN ('anthropic', 'google')`),
  check("organization_ai_credentials_ciphertext", sql`length(${table.ciphertext}) >= 24 AND ${table.ciphertext} NOT GLOB '*[^A-Za-z0-9+/=]*'`),
  check("organization_ai_credentials_iv", sql`length(${table.iv}) = 16 AND ${table.iv} NOT GLOB '*[^A-Za-z0-9+/]*'`),
  check("organization_ai_credentials_key_version", sql`typeof(${table.keyVersion}) = 'integer' AND ${table.keyVersion} >= 1`),
  check("organization_ai_credentials_status", sql`${table.status} IN ('usable', 'needs_check')`),
  check("organization_ai_credentials_state_version", sql`typeof(${table.stateVersion}) = 'integer' AND ${table.stateVersion} >= 1`),
  check("organization_ai_credentials_times", sql`typeof(${table.registeredAtMs}) = 'integer' AND ${table.registeredAtMs} >= 0 AND typeof(${table.confirmedAtMs}) = 'integer' AND ${table.confirmedAtMs} >= ${table.registeredAtMs}`),
  check("organization_ai_credentials_paid_key", sql`(${table.provider} = 'google' AND ${table.paidKeyConfirmedAtMs} IS NOT NULL AND typeof(${table.paidKeyConfirmedAtMs}) = 'integer' AND ${table.paidKeyConfirmedAtMs} >= 0) OR (${table.provider} = 'anthropic' AND ${table.paidKeyConfirmedAtMs} IS NULL)`),
  check("organization_ai_credentials_last_failure", sql`(${table.lastFailureKind} IS NULL AND ${table.lastFailureAtMs} IS NULL) OR (${table.lastFailureKind} IS NOT NULL AND ${table.lastFailureKind} IN ('key_rejected', 'permission_denied', 'model_unavailable', 'billing_blocked') AND ${table.lastFailureAtMs} IS NOT NULL AND typeof(${table.lastFailureAtMs}) = 'integer' AND ${table.lastFailureAtMs} >= 0)`),
]);

export const aiKeyAttemptLimits = sqliteTable("ai_key_attempt_limits", {
  scope: text("scope").notNull(),
  subjectHash: text("subject_hash").notNull(),
  windowStartMs: integer("window_start_ms").notNull(),
  attemptCount: integer("attempt_count").notNull(),
}, (table) => [
  primaryKey({ columns: [table.scope, table.subjectHash] }),
  index("ai_key_attempt_limits_window_start_idx").on(table.windowStartMs),
  check("ai_key_attempt_limits_scope", sql`${table.scope} IN ('password', 'confirmation')`),
  check("ai_key_attempt_limits_subject_hash", sql`length(${table.subjectHash}) = 64 AND ${table.subjectHash} NOT GLOB '*[^0-9a-f]*'`),
  check("ai_key_attempt_limits_window_start_ms", sql`typeof(${table.windowStartMs}) = 'integer' AND ${table.windowStartMs} >= 0`),
  check("ai_key_attempt_limits_attempt_count", sql`typeof(${table.attemptCount}) = 'integer' AND ${table.attemptCount} >= 0`),
]);

export const organizationCostLines = sqliteTable("organization_cost_lines", {
  organizationId: text("organization_id").primaryKey().references(() => organization.id, { onDelete: "cascade" }),
  warningJpy: integer("warning_jpy").notNull(),
  stopJpy: integer("stop_jpy").notNull(),
  version: integer("version").notNull(),
  updatedAtMs: integer("updated_at_ms").notNull(),
}, (table) => [
  check("organization_cost_lines_amounts", sql`typeof(${table.warningJpy}) = 'integer' AND typeof(${table.stopJpy}) = 'integer' AND ${table.warningJpy} >= 1 AND ${table.warningJpy} <= ${table.stopJpy} AND ${table.stopJpy} <= 10000`),
  check("organization_cost_lines_version", sql`typeof(${table.version}) = 'integer' AND ${table.version} >= 1`),
  check("organization_cost_lines_updated_at_ms", sql`typeof(${table.updatedAtMs}) = 'integer' AND ${table.updatedAtMs} >= 0`),
]);
