import {
  CONSENT_DOCUMENT_KINDS,
  CURRENT_CONSENT_VERSIONS,
  currentExternalAiConsent,
  hasCurrentTermsPrivacyConsent,
  type ConsentPurpose,
  type ConsentRecord,
  type ConsentInput,
  type ConsentVersions,
} from "@minori/contracts";

import { joinSql, sql, type SqlFragment } from "../retention/sql.js";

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

function insertConsentStatement(
  database: D1Database,
  userId: string,
  input: ConsentInput,
  nowMs: number,
): D1PreparedStatement {
  return database
    .prepare(
      `INSERT INTO consent_records
         (id, user_id, purpose, resource_scope, consent_version, recorded_at_ms, withdrawn_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, NULL)
       ON CONFLICT DO NOTHING`,
    )
    .bind(crypto.randomUUID(), userId, input.purpose, input.resource_scope, input.consent_version, nowMs);
}

export async function recordRegistrationConsents(
  database: D1Database,
  userId: string,
  versions: ConsentVersions,
  nowMs: number,
): Promise<void> {
  await database.batch(
    CONSENT_DOCUMENT_KINDS.map((kind) =>
      insertConsentStatement(
        database,
        userId,
        { purpose: "terms_privacy", resource_scope: kind, consent_version: versions[kind] },
        nowMs,
      )
    ),
  );
}

export async function userHasCurrentTermsPrivacyConsent(
  database: D1Database,
  userId: string,
): Promise<boolean> {
  const result = await database
    .prepare(
      `SELECT ${SELECT_COLUMNS}
       FROM consent_records
       WHERE user_id = ? AND purpose = 'terms_privacy' AND withdrawn_at_ms IS NULL`,
    )
    .bind(userId)
    .all<ConsentRow>();
  return hasCurrentTermsPrivacyConsent(result.results.map(toConsentRecord));
}

export function currentTermsPrivacyConsentExists(userId: string): SqlFragment {
  return joinSql(CONSENT_DOCUMENT_KINDS.map((kind) => sql`EXISTS (SELECT 1 FROM consent_records AS agreed
    WHERE agreed.user_id = ${userId} AND agreed.purpose = 'terms_privacy' AND agreed.resource_scope = ${kind}
      AND agreed.consent_version = ${CURRENT_CONSENT_VERSIONS[kind]} AND agreed.withdrawn_at_ms IS NULL)`), " AND ");
}

export function currentExternalAiConsentExists(userColumn: string, parameters: { readonly scope: string; readonly version: string }): string {
  return `EXISTS (SELECT 1 FROM consent_records AS consent
    WHERE consent.user_id = ${userColumn} AND consent.purpose = 'external_ai' AND consent.resource_scope = ${parameters.scope}
      AND consent.consent_version = ${parameters.version} AND consent.withdrawn_at_ms IS NULL)`;
}

export async function userHasCurrentExternalAiConsent(
  database: D1Database,
  userId: string,
): Promise<boolean> {
  const result = await database
    .prepare(
      `SELECT ${SELECT_COLUMNS}
       FROM consent_records
       WHERE user_id = ? AND purpose = 'external_ai' AND withdrawn_at_ms IS NULL`,
    )
    .bind(userId)
    .all<ConsentRow>();
  return currentExternalAiConsent(result.results.map(toConsentRecord)) !== null;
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

export async function createConsent(
  database: D1Database,
  userId: string,
  input: ConsentInput,
  nowMs: number,
): Promise<ConsentRecord> {
  const [, selected] = await database.batch<ConsentRow>([
    insertConsentStatement(database, userId, input, nowMs),
    database
      .prepare(
        `SELECT ${SELECT_COLUMNS}
         FROM consent_records
         WHERE user_id = ? AND purpose = ? AND resource_scope = ?
           AND consent_version = ? AND withdrawn_at_ms IS NULL`,
      )
      .bind(userId, input.purpose, input.resource_scope, input.consent_version),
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
  effects: readonly D1PreparedStatement[] = [],
): Promise<WithdrawConsentResult> {
  const results = await database.batch<ConsentRow>([
    database
      .prepare(
        `UPDATE consent_records
         SET withdrawn_at_ms = max(?, recorded_at_ms)
         WHERE id = ? AND user_id = ? AND withdrawn_at_ms IS NULL`,
      )
      .bind(nowMs, consentId, userId),
    ...effects,
    database
      .prepare(`SELECT ${SELECT_COLUMNS} FROM consent_records WHERE id = ? AND user_id = ?`)
      .bind(consentId, userId),
  ]);
  const row = results.at(-1)?.results[0];
  return row === undefined ? { kind: "not_found" } : { kind: "withdrawn", record: toConsentRecord(row) };
}
