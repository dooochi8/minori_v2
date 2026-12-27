import { applyDueConversationRetentionChanges, describeFailure } from "../../domain/retention/conversation-retention.js";
import { purgeExpiredClientErrorCounts, purgeExpiredClientErrorReportLimits } from "../../domain/client-errors/store.js";
import { purgeDueAccountDeletions } from "../../domain/account-deletion/purge.js";
import { purgeExpiredFeedbackSnapshots } from "../../domain/feedback/submissions.js";
import { purgeExpiredHistoryTitles } from "../../domain/retention/history-titles.js";
import { purgeExpiredUsageAndAuditLogs } from "../../domain/retention/usage-audit-logs.js";
import { runLoggedScheduledTask, type ScheduledTaskOutcome } from "../scheduled-run.js";

async function purgeAccountDeletions(bindings: Pick<CloudflareBindings, "DB" | "FILES">, scheduledTime: number): Promise<object> {
  const { failures, ...summary } = await purgeDueAccountDeletions(bindings.DB, bindings.FILES, scheduledTime);
  for (const failure of failures) {
    console.error(JSON.stringify({ event: "account_deletion.purge_failed", job_id: failure.jobId, error: describeFailure(failure.error) }));
  }
  if (failures.length > 0) throw new Error("ACCOUNT_PURGE_FAILED");
  return summary;
}

export async function runScheduledRetention(bindings: Pick<CloudflareBindings, "DB" | "FILES">, scheduledTime: number): Promise<readonly ScheduledTaskOutcome[]> {
  return [
    await runLoggedScheduledTask("retention.scheduled", () => applyDueConversationRetentionChanges(bindings.DB, scheduledTime)),
    await runLoggedScheduledTask("retention.history_titles", () => purgeExpiredHistoryTitles(bindings.DB, scheduledTime)),
    await runLoggedScheduledTask("retention.feedback_snapshots", () => purgeExpiredFeedbackSnapshots(bindings.DB, scheduledTime)),
    await runLoggedScheduledTask("account_deletion.purge", () => purgeAccountDeletions(bindings, scheduledTime)),
    await runLoggedScheduledTask("retention.usage_audit_logs", () => purgeExpiredUsageAndAuditLogs(bindings.DB, scheduledTime)),
    await runLoggedScheduledTask("retention.client_error_counts", () => purgeExpiredClientErrorCounts(bindings.DB, scheduledTime)),
    await runLoggedScheduledTask("retention.client_error_report_limits", () => purgeExpiredClientErrorReportLimits(bindings.DB, scheduledTime)),
  ];
}
