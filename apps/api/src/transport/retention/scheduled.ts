import { applyDueConversationRetentionChanges, describeFailure } from "../../domain/retention/conversation-retention.js";
import { purgeExpiredFeedbackSnapshots } from "../../domain/feedback/submissions.js";
import { purgeExpiredHistoryTitles } from "../../domain/retention/history-titles.js";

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

export async function runScheduledRetention(bindings: Pick<CloudflareBindings, "DB">, scheduledTime: number): Promise<void> {
  const outcomes = [
    await runLoggedRetentionTask("retention.scheduled", () => applyDueConversationRetentionChanges(bindings.DB, scheduledTime)),
    await runLoggedRetentionTask("retention.history_titles", () => purgeExpiredHistoryTitles(bindings.DB, scheduledTime)),
    await runLoggedRetentionTask("retention.feedback_snapshots", () => purgeExpiredFeedbackSnapshots(bindings.DB, scheduledTime)),
  ];
  for (const outcome of outcomes) {
    if (!outcome.ok) throw outcome.error;
  }
}
