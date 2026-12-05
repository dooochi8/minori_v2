import { applyDueConversationRetentionChanges } from "../../domain/retention/conversation-retention.js";

export async function runScheduledRetention(bindings: Pick<CloudflareBindings, "DB">, scheduledTime: number): Promise<void> {
  const report = await applyDueConversationRetentionChanges(bindings.DB, scheduledTime);
  console.info(JSON.stringify({ event: "retention.scheduled", ...report }));
}
