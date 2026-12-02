import {
  CONSENT_DOCUMENTS,
  CURRENT_CONSENT_VERSIONS,
  type ConsentPurpose,
  type ConsentRecord,
  type ConsentVersions,
  type TermsPrivacyConsentInput,
} from "@minori/contracts";

interface ConsentRow {
  id: string;
  user_id: string;
  purpose: ConsentPurpose;
  resource_scope: string;
  consent_version: string;
  recorded_at_ms: number;
  withdrawn_at_ms: number | null;
}

export type WithdrawConsentResult =
  | { readonly kind: "withdrawn"; readonly record: ConsentRecord }
  | { readonly kind: "not_found" };

const SELECT_COLUMNS =
  "id, user_id, purpose, resource_scope, consent_version, recorded_at_ms, withdrawn_at_ms";

function toConsentRecord(row: ConsentRow): ConsentRecord {
  return {
    id: row.id,
    purpose: row.purpose,
    actor_user_id: row.user_id,
    resource_scope: row.resource_scope,
    consent_version: row.consent_version,
    recorded_at: new Date(row.recorded_at_ms).toISOString(),
    withdrawn_at: row.withdrawn_at_ms === null ? null : new Date(row.withdrawn_at_ms).toISOString(),
  };
}

function insertTermsPrivacyStatement(
  database: D1Database,
  userId: string,
  input: TermsPrivacyConsentInput,
  nowMs: number,
): D1PreparedStatement {
  return database
    .prepare(
      `INSERT INTO consent_records
         (id, user_id, purpose, resource_scope, consent_version, recorded_at_ms, withdrawn_at_ms)
       VALUES (?, ?, 'terms_privacy', ?, ?, ?, NULL)
       ON CONFLICT DO NOTHING`,
    )
    .bind(crypto.randomUUID(), userId, input.resource_scope, input.consent_version, nowMs);
}

export async function recordRegistrationConsents(
  database: D1Database,
  userId: string,
  versions: ConsentVersions,
  nowMs: number,
): Promise<void> {
  await database.batch(
    CONSENT_DOCUMENTS.map((document) =>
      insertTermsPrivacyStatement(
        database,
        userId,
        {
          purpose: "terms_privacy",
          resource_scope: document.kind,
          consent_version: versions[document.kind],
        },
        nowMs,
      )
    ),
  );
}

export async function hasCurrentTermsPrivacyConsent(
  database: D1Database,
  userId: string,
  versions: ConsentVersions = CURRENT_CONSENT_VERSIONS,
): Promise<boolean> {
  const row = await database
    .prepare(
      `SELECT COUNT(DISTINCT resource_scope) AS documents
       FROM consent_records
       WHERE user_id = ?
         AND purpose = 'terms_privacy'
         AND withdrawn_at_ms IS NULL
         AND ((resource_scope = 'terms' AND consent_version = ?)
           OR (resource_scope = 'privacy' AND consent_version = ?))`,
    )
    .bind(userId, versions.terms, versions.privacy)
    .first<{ documents: number }>();
  return row?.documents === CONSENT_DOCUMENTS.length;
}

export async function listConsents(
  database: D1Database,
  userId: string,
): Promise<ConsentRecord[]> {
  const result = await database
    .prepare(
      `SELECT ${SELECT_COLUMNS}
       FROM consent_records
       WHERE user_id = ?
       ORDER BY recorded_at_ms DESC, id`,
    )
    .bind(userId)
    .all<ConsentRow>();
  return result.results.map(toConsentRecord);
}

export async function createTermsPrivacyConsent(
  database: D1Database,
  userId: string,
  input: TermsPrivacyConsentInput,
  nowMs: number,
): Promise<ConsentRecord> {
  const [, selected] = await database.batch<ConsentRow>([
    insertTermsPrivacyStatement(database, userId, input, nowMs),
    database
      .prepare(
        `SELECT ${SELECT_COLUMNS}
         FROM consent_records
         WHERE user_id = ? AND purpose = 'terms_privacy' AND resource_scope = ?
           AND consent_version = ? AND withdrawn_at_ms IS NULL`,
      )
      .bind(userId, input.resource_scope, input.consent_version),
  ]);
  const row = selected?.results[0];
  if (row === undefined) throw new Error("CONSENT_RECORD_UNAVAILABLE");
  return toConsentRecord(row);
}

export async function withdrawConsent(
  database: D1Database,
  userId: string,
  consentId: string,
  nowMs: number,
): Promise<WithdrawConsentResult> {
  const [, selected] = await database.batch<ConsentRow>([
    database
      .prepare(
        `UPDATE consent_records
         SET withdrawn_at_ms = max(?, recorded_at_ms)
         WHERE id = ? AND user_id = ? AND withdrawn_at_ms IS NULL`,
      )
      .bind(nowMs, consentId, userId),
    database
      .prepare(`SELECT ${SELECT_COLUMNS} FROM consent_records WHERE id = ? AND user_id = ?`)
      .bind(consentId, userId),
  ]);
  const row = selected?.results[0];
  return row === undefined ? { kind: "not_found" } : { kind: "withdrawn", record: toConsentRecord(row) };
}
