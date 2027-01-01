import { purgeExpiredAiKeyAttempts } from "../../domain/ai-keys/attempt-limits.js";
import { resolveAiKeyring } from "../../domain/ai-keys/encryption.js";
import { reencryptOutdatedAiKeys } from "../../domain/ai-keys/reencryption.js";
import { applyDueConversationRetentionChanges, describeFailure } from "../../domain/retention/conversation-retention.js";
import { purgeExpiredClientErrorCounts, purgeExpiredClientErrorReportLimits } from "../../domain/client-errors/store.js";
import { purgeDueAccountDeletions } from "../../domain/account-deletion/purge.js";
import { closeExpiredWaitingRuns } from "../../domain/ai/waiting-runs.js";
import { purgeExpiredFeedbackSnapshots } from "../../domain/feedback/submissions.js";
import { purgeExpiredBodies } from "../../domain/retention/expired-bodies.js";
import { purgeExpiredHistoryTitles } from "../../domain/retention/history-titles.js";
import { purgeExpiredUsageAndAuditLogs } from "../../domain/retention/usage-audit-logs.js";
import { eraseEndedSupportGrantReasons } from "../../domain/support-access/reason-retention.js";
import { runLoggedScheduledTask, type ScheduledTaskOutcome } from "../scheduled-run.js";

async function purgeAccountDeletions(bindings: Pick<CloudflareBindings, "DB" | "FILES">, scheduledTime: number): Promise<object> {
  const { failures, ...summary } = await purgeDueAccountDeletions(bindings.DB, bindings.FILES, scheduledTime);
  for (const failure of failures) {
    console.error(JSON.stringify({ event: "account_deletion.purge_failed", job_id: failure.jobId, error: describeFailure(failure.error) }));
  }
  if (failures.length > 0) throw new Error("ACCOUNT_PURGE_FAILED");
  return summary;
}

async function closeWaitingRuns(database: D1Database, scheduledTime: number): Promise<object> {
  const { closed, unclosable } = await closeExpiredWaitingRuns(database, scheduledTime);
  if (unclosable.length > 0) {
    throw new Error(`WAITING_RUNS_UNCLOSABLE: ${JSON.stringify({ closed, unclosable: unclosable.length, runs: unclosable.slice(0, 10) })}`);
  }
  return { closed };
}

async function reencryptAiKeys(bindings: CloudflareBindings): Promise<object> {
  const summary = await reencryptOutdatedAiKeys(bindings.DB, await resolveAiKeyring(bindings));
  if (summary.undecryptable > 0) throw new Error(`AI_KEYS_UNDECRYPTABLE: ${JSON.stringify(summary)}`);
  return summary;
}

export async function runScheduledRetention(bindings: CloudflareBindings, scheduledTime: number): Promise<readonly ScheduledTaskOutcome[]> {
  return [
    await runLoggedScheduledTask("retention.scheduled", () => applyDueConversationRetentionChanges(bindings.DB, scheduledTime)),
    await runLoggedScheduledTask("retention.expired_bodies", () => purgeExpiredBodies(bindings.DB, scheduledTime)),
    await runLoggedScheduledTask("retention.waiting_runs", () => closeWaitingRuns(bindings.DB, scheduledTime)),
    await runLoggedScheduledTask("retention.history_titles", () => purgeExpiredHistoryTitles(bindings.DB, scheduledTime)),
    await runLoggedScheduledTask("retention.feedback_snapshots", () => purgeExpiredFeedbackSnapshots(bindings.DB, scheduledTime)),
    await runLoggedScheduledTask("retention.support_grant_reasons", () => eraseEndedSupportGrantReasons(bindings.DB, scheduledTime)),
    await runLoggedScheduledTask("account_deletion.purge", () => purgeAccountDeletions(bindings, scheduledTime)),
    await runLoggedScheduledTask("retention.usage_audit_logs", () => purgeExpiredUsageAndAuditLogs(bindings.DB, scheduledTime)),
    await runLoggedScheduledTask("retention.client_error_counts", () => purgeExpiredClientErrorCounts(bindings.DB, scheduledTime)),
    await runLoggedScheduledTask("retention.client_error_report_limits", () => purgeExpiredClientErrorReportLimits(bindings.DB, scheduledTime)),
    await runLoggedScheduledTask("retention.ai_key_attempts", () => purgeExpiredAiKeyAttempts(bindings.DB, scheduledTime)),
    await runLoggedScheduledTask("ai_keys.reencrypt", () => reencryptAiKeys(bindings)),
  ];
}
