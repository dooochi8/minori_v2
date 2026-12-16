import { purgeDueAccountDeletions } from "../../domain/account-deletion/purge.js";

export async function runScheduledAccountPurge(
  bindings: Pick<CloudflareBindings, "DB" | "FILES">,
  scheduledTime: number,
): Promise<void> {
  const summary = await purgeDueAccountDeletions(bindings.DB, bindings.FILES, scheduledTime);
  if (summary.due > 0) console.info(JSON.stringify({ event: "account_deletion.purge", ...summary }));
  if (summary.failed > 0) throw new Error("ACCOUNT_PURGE_FAILED");
}
