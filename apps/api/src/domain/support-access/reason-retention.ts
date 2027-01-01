import { SUPPORT_GRANT_REASON_RETENTION_MS } from "@minori/contracts";

import { changedRows, prepareSql, sql } from "../retention/sql.js";
import { supportGrantEndedBy } from "./conditions.js";

export async function eraseEndedSupportGrantReasons(database: D1Database, nowEpochMs: number): Promise<{ readonly erased: number }> {
  const erasure = sql`UPDATE support_access_grants AS support_grant SET reason = NULL
    WHERE support_grant.reason IS NOT NULL AND ${supportGrantEndedBy(nowEpochMs - SUPPORT_GRANT_REASON_RETENTION_MS)}`;
  return { erased: changedRows(await prepareSql(database, erasure).run(), "support grant reason erasure") };
}
