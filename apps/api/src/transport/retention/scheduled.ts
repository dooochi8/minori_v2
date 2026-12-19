import { applyDueConversationRetentionChanges, describeFailure } from "../../domain/retention/conversation-retention.js";
import { purgeExpiredClientErrorCounts } from "../../domain/client-errors/store.js";
import { purgeDueAccountDeletions } from "../../domain/account-deletion/purge.js";
import { purgeExpiredFeedbackSnapshots } from "../../domain/feedback/submissions.js";
import { purgeExpiredHistoryTitles } from "../../domain/retention/history-titles.js";
import { purgeExpiredUsageAndAuditLogs } from "../../domain/retention/usage-audit-logs.js";

type RetentionTaskOutcome = { readonly ok: true } | { readonly ok: false; readonly error: unknown };

async function runLoggedRetentionTask(event: string, task: () => Promise<object>): Promise<RetentionTaskOutcome> {
  try {
    console.info(JSON.stringify({ event, ...(await task()) }));
    return { ok: true };
  } catch (error) {
    console.error(JSON.stringify({ event, error: describeFailure(error) }));
    return { ok: false, error };
  }
}

async function purgeAccountDeletions(bindings: Pick<CloudflareBindings, "DB" | "FILES">, scheduledTime: number): Promise<object> {
  const { failures, ...summary } = await purgeDueAccountDeletions(bindings.DB, bindings.FILES, scheduledTime);
  for (const failure of failures) {
    console.error(JSON.stringify({ event: "account_deletion.purge_failed", job_id: failure.jobId, error: describeFailure(failure.error) }));
  }
  if (failures.length > 0) throw new Error("ACCOUNT_PURGE_FAILED");
  return summary;
}

export async function runScheduledRetention(bindings: Pick<CloudflareBindings, "DB" | "FILES">, scheduledTime: number): Promise<void> {
  const outcomes = [
    await runLoggedRetentionTask("retention.scheduled", () => applyDueConversationRetentionChanges(bindings.DB, scheduledTime)),
    await runLoggedRetentionTask("retention.history_titles", () => purgeExpiredHistoryTitles(bindings.DB, scheduledTime)),
    await runLoggedRetentionTask("retention.feedback_snapshots", () => purgeExpiredFeedbackSnapshots(bindings.DB, scheduledTime)),
    await runLoggedRetentionTask("account_deletion.purge", () => purgeAccountDeletions(bindings, scheduledTime)),
    await runLoggedRetentionTask("retention.usage_audit_logs", () => purgeExpiredUsageAndAuditLogs(bindings.DB, scheduledTime)),
    await runLoggedRetentionTask("retention.client_error_counts", () => purgeExpiredClientErrorCounts(bindings.DB, scheduledTime)),
  ];
  for (const outcome of outcomes) {
    if (!outcome.ok) throw outcome.error;
  }
}
