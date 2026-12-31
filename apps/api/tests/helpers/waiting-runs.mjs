import { createDurableAiRepository } from "../../dist/domain/ai/index.js";
import { createDurableRunCancellation } from "../../dist/domain/ai/run-cancellation.js";
import { currentJstMonthlyPeriod } from "../../dist/domain/usage/index.js";
import { externalAiConsentStatement } from "./external-ai-consent.mjs";
import { gardenMemberStatements } from "./garden-member.mjs";

export const RESERVED = { credits: 2, providerCostJpyMicros: 100 };
export const WAITING_FEATURE = "mail-reply";

export async function insertPrincipal(database, { organizationId, userId }) {
  await database.batch([
    database.prepare("INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?1, ?1, ?1 || '@example.test', 1, 1, 1)").bind(userId),
    ...gardenMemberStatements(database, { organizationId, userId, role: "member", now: 1 }),
    externalAiConsentStatement(database, userId, 1),
  ]);
}

export async function acceptWaitingRun(database, { organizationId, userId, key, acceptedAt, expiresAt }) {
  const { run } = await createDurableAiRepository(database).acceptRun({
    organizationId,
    userId,
    featureId: WAITING_FEATURE,
    operation: "waiting-run",
    idempotencyKey: `waiting-run-${key}`,
    payloadFingerprint: `payload-${key}`,
    acceptedAt,
    providerId: "synthetic",
    modelId: "synthetic-text",
    inputJson: "{}",
    inputRetention: { expiresAt, days: 365, decidedAt: acceptedAt },
    usage: {
      userCreditLimit: 1_000,
      providerCostJpyMicrosLimit: 100_000,
      reservation: {
        period: currentJstMonthlyPeriod(Date.parse(acceptedAt)),
        userCreditUnit: "generation_credit",
        reservedUserCredits: RESERVED.credits,
        reservedProviderCostJpyMicros: RESERVED.providerCostJpyMicros,
      },
    },
  });
  return run.id;
}

export const withdrawExternalAiConsent = (database, { userId }) =>
  database.prepare("UPDATE consent_records SET withdrawn_at_ms = 2 WHERE user_id = ?1 AND purpose = 'external_ai'").bind(userId).run();

export const cancelWaitingRun = (database, { organizationId, userId, runId, now }) =>
  createDurableRunCancellation(database).cancel({ organizationId, userId, runId, idempotencyKey: `cancel-${runId}`, now });

export const BLOCKERS = {
  "外部AIの許可を取り消した": withdrawExternalAiConsent,
  "利用者が停止した": (database, { userId }) => database.prepare("UPDATE user_account_states SET status = 'suspended' WHERE user_id = ?1").bind(userId).run(),
  "園から抜けた": (database, { userId }) => database.prepare("DELETE FROM member WHERE user_id = ?1").bind(userId).run(),
  "在籍が停止した": (database, { userId }) => database.prepare("UPDATE membership_states SET status = 'suspended' WHERE user_id = ?1").bind(userId).run(),
  "園が停止した": (database, { organizationId }) => database.prepare("UPDATE organization_states SET status = 'suspended' WHERE organization_id = ?1").bind(organizationId).run(),
};
