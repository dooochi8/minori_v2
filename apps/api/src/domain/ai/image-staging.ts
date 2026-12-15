import { systemClock } from "../../platform/clock.js";

export interface GeneratedImageCleanupCursor {
  readonly retentionExpiresAt: string;
  readonly runId: string;
}

export interface GeneratedImageCleanupRequest {
  readonly now?: string;
  readonly limit?: number;
  readonly cursor?: GeneratedImageCleanupCursor | null;
}

export interface GeneratedImageCleanupResult {
  readonly scanned: number;
  /** Receipts confirmed as purged, including an already absent R2 object. */
  readonly cleaned: number;
  readonly published: number;
  readonly skipped: number;
  readonly failed: number;
  readonly nextCursor: GeneratedImageCleanupCursor | null;
}

interface StagingRow {
  readonly run_id: string;
  readonly organization_id: string;
  readonly user_id: string;
  readonly object_key: string;
  readonly sha256: string;
  readonly byte_length: number;
  readonly retention_expires_at: string;
  readonly status: "staging" | "purging" | "purged";
  readonly updated_at: string;
}

function isTimestamp(value: string): boolean {
  return Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}

async function matchesObject(object: R2ObjectBody, row: StagingRow): Promise<boolean> {
  if (object.size !== row.byte_length || object.httpMetadata?.contentType !== "image/png" || !object.etag || !object.version) return false;
  const bytes = new Uint8Array(row.byte_length);
  const reader = object.body.getReader();
  let offset = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (offset + chunk.value.byteLength > bytes.byteLength) return false;
      bytes.set(chunk.value, offset);
      offset += chunk.value.byteLength;
    }
  } finally {
    void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  if (offset !== bytes.byteLength) return false;
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(hash, (value) => value.toString(16).padStart(2, "0")).join("") === row.sha256;
}

/** Explicit maintenance; published images remain under the normal file lifecycle. */
export async function runGeneratedImageCleanup(
  dependencies: { readonly database: D1Database; readonly bucket: R2Bucket },
  request: GeneratedImageCleanupRequest = {},
): Promise<GeneratedImageCleanupResult> {
  const now = request.now ?? systemClock.isoString();
  const limit = request.limit ?? 100;
  const cursor = request.cursor ?? null;
  if (!isTimestamp(now) || !Number.isSafeInteger(limit) || limit < 1 || limit > 100 || (cursor !== null && (!isTimestamp(cursor.retentionExpiresAt) || typeof cursor.runId !== "string" || !cursor.runId))) throw new Error("generated_image_cleanup_invalid_input");
  const staleBefore = new Date(Date.parse(now) - 60_000).toISOString();
  const rows = await dependencies.database.prepare("SELECT run_id, organization_id, user_id, object_key, sha256, byte_length, retention_expires_at, status, updated_at FROM ai_generated_image_staging WHERE status <> 'published' AND retention_expires_at <= ?1 AND (?2 IS NULL OR retention_expires_at > ?2 OR (retention_expires_at = ?2 AND run_id > ?3)) ORDER BY retention_expires_at, run_id LIMIT ?4").bind(now, cursor?.retentionExpiresAt ?? null, cursor?.runId ?? null, limit).all<StagingRow>();
  let cleaned = 0;
  let published = 0;
  let skipped = 0;
  let failed = 0;
  for (const row of rows.results) {
    const canonicalKey = `private/${encodeURIComponent(row.organization_id)}/${encodeURIComponent(row.user_id)}/generated:${row.run_id}.png`;
    if (row.object_key !== canonicalKey || !/^[a-f0-9]{64}$/u.test(row.sha256) || !Number.isSafeInteger(row.byte_length) || row.byte_length < 1 || row.byte_length > 5 * 1024 * 1024) { skipped++; continue; }
    try {
      const artifact = await dependencies.database.prepare("SELECT id FROM artifacts WHERE run_id = ?1 LIMIT 1").bind(row.run_id).first();
      if (artifact !== null) {
        await dependencies.database.prepare("UPDATE ai_generated_image_staging SET status = 'published', updated_at = ?2 WHERE run_id = ?1 AND EXISTS (SELECT 1 FROM artifacts WHERE run_id = ?1)").bind(row.run_id, now).run();
        published++;
        continue;
      }
      const claim = await dependencies.database.prepare("UPDATE ai_generated_image_staging SET status = 'purging', updated_at = ?2 WHERE run_id = ?1 AND status = ?3 AND updated_at = ?4 AND retention_expires_at <= ?2 AND (status <> 'purging' OR updated_at <= ?5) AND NOT EXISTS (SELECT 1 FROM artifacts WHERE run_id = ?1) AND NOT EXISTS (SELECT 1 FROM ai_dispatch_outbox WHERE run_id = ?1 AND status = 'leased' AND lease_expires_at > ?2)").bind(row.run_id, now, row.status, row.updated_at, staleBefore).run();
      if (claim.meta.changes !== 1) { skipped++; continue; }
      const object = await dependencies.bucket.get(row.object_key);
      if (object !== null) {
        if (!("body" in object) || !await matchesObject(object, row)) { skipped++; continue; }
        await dependencies.bucket.delete(row.object_key);
      }
      // Keep the tombstone: a delayed R2 write/acknowledgement can be found by a later sweep.
      const completed = await dependencies.database.prepare("UPDATE ai_generated_image_staging SET status = 'purged' WHERE run_id = ?1 AND status = 'purging' AND updated_at = ?2 AND NOT EXISTS (SELECT 1 FROM artifacts WHERE run_id = ?1)").bind(row.run_id, now).run();
      if (completed.meta.changes === 1) cleaned++;
      else skipped++;
    } catch {
      failed++;
    }
  }
  const last = rows.results.at(-1);
  return Object.freeze({ scanned: rows.results.length, cleaned, published, skipped, failed, nextCursor: rows.results.length === limit && last !== undefined ? { retentionExpiresAt: last.retention_expires_at, runId: last.run_id } : null });
}
