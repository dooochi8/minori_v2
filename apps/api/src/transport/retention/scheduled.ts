import { applyDueConversationRetentionChanges, describeFailure } from "../../domain/retention/conversation-retention.js";
import { purgeExpiredHistoryTitles } from "../../domain/retention/history-titles.js";

async function logged<T extends object>(event: string, task: () => Promise<T>): Promise<unknown> {
  try {
    console.info(JSON.stringify({ event, ...(await task()) }));
    return null;
  } catch (error) {
    console.error(JSON.stringify({ event, error: describeFailure(error) }));
    return error;
  }
}

export async function runScheduledRetention(bindings: Pick<CloudflareBindings, "DB">, scheduledTime: number): Promise<void> {
  const policyFailure = await logged("retention.scheduled", () => applyDueConversationRetentionChanges(bindings.DB, scheduledTime));
  const titleFailure = await logged("retention.history_titles", () => purgeExpiredHistoryTitles(bindings.DB, scheduledTime));
  const failure = policyFailure ?? titleFailure;
  if (failure !== null) throw failure;
}
