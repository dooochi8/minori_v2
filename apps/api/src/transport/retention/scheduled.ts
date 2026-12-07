import { applyDueConversationRetentionChanges } from "../../domain/retention/conversation-retention.js";

export async function runScheduledRetention(bindings: Pick<CloudflareBindings, "DB">, scheduledTime: number): Promise<void> {
  try {
    const report = await applyDueConversationRetentionChanges(bindings.DB, scheduledTime);
    console.info(JSON.stringify({ event: "retention.scheduled", ...report }));
  } catch (error) {
    console.error(JSON.stringify({ event: "retention.scheduled", error: error instanceof Error ? `${error.name}: ${error.message}` : "unknown" }));
    throw error;
  }
}
