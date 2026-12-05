import { applyDueConversationRetentionChanges, type ScheduledRetentionReport } from "../../domain/retention/conversation-retention.js";

export function runScheduledRetention(bindings: Pick<CloudflareBindings, "DB">, scheduledTime: number): Promise<ScheduledRetentionReport> {
  return applyDueConversationRetentionChanges(bindings.DB, scheduledTime);
}
