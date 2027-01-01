import { SUPPORT_GRANT_MAX_MS, SUPPORT_GRANT_REASON_RETENTION_DAYS } from "@minori/contracts";

import { changedRows } from "../retention/sql.js";

const DAY_MS = 86_400_000;

const ERASE_ENDED_GRANT_REASONS = `UPDATE support_access_grants SET reason = NULL WHERE id IN (
  SELECT support_grant.id FROM support_access_grants AS support_grant
    JOIN consent_records AS consent ON consent.id = support_grant.consent_id
  WHERE support_grant.reason IS NOT NULL AND support_grant.expires_at_ms <= ?1 + ${SUPPORT_GRANT_MAX_MS}
    AND min(support_grant.expires_at_ms, ifnull(consent.withdrawn_at_ms, support_grant.expires_at_ms)) <= ?1)`;

export async function eraseEndedSupportGrantReasons(database: D1Database, nowEpochMs: number): Promise<{ readonly erased: number }> {
  const endedBy = nowEpochMs - SUPPORT_GRANT_REASON_RETENTION_DAYS * DAY_MS;
  return { erased: changedRows(await database.prepare(ERASE_ENDED_GRANT_REASONS).bind(endedBy).run(), "support grant reason erasure") };
}
