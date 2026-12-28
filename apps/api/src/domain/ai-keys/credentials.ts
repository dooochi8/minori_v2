import {
  AI_KEY_FAILURE_KINDS,
  AI_KEY_STATUSES,
  isAiKeyProvider,
  isOneOf,
  type AiKeyFailureKind,
  type AiKeyProvider,
  type AiKeyStatus,
} from "@minori/contracts";

import { isAuthorizationGuardFailure } from "../ai/persistence-private.js";
import { changedRows, prepareSql, sql, type SqlFragment } from "../retention/sql.js";
import { actorIsOwner, type AiKeyActor } from "./actor.js";
import type { AiKeyIdentity, SealedAiKey } from "./encryption.js";

export interface StoredAiKey {
  readonly credentialId: string;
  readonly provider: AiKeyProvider;
  readonly status: AiKeyStatus;
  readonly stateVersion: number;
  readonly registeredAtMs: number;
  readonly registeredByName: string | null;
  readonly confirmedAtMs: number;
  readonly paidKeyConfirmedAtMs: number | null;
  readonly lastFailure: Readonly<{ kind: AiKeyFailureKind; atMs: number }> | null;
}

interface StoredAiKeyRow {
  readonly id: string;
  readonly provider: string;
  readonly status: string;
  readonly state_version: number;
  readonly registered_at_ms: number;
  readonly registered_by_name: string | null;
  readonly confirmed_at_ms: number;
  readonly paid_key_confirmed_at_ms: number | null;
  readonly last_failure_kind: string | null;
  readonly last_failure_at_ms: number | null;
}

function storedFailure(kind: string | null, atMs: number | null): StoredAiKey["lastFailure"] {
  if (kind === null && atMs === null) return null;
  if (!isOneOf(AI_KEY_FAILURE_KINDS, kind) || atMs === null) throw new Error("AI_KEY_ROW_INVALID");
  return { kind, atMs };
}

function storedAiKey(row: StoredAiKeyRow): StoredAiKey {
  const { provider, status, last_failure_kind: failureKind, last_failure_at_ms: failureAtMs } = row;
  if (!isAiKeyProvider(provider) || !isOneOf(AI_KEY_STATUSES, status)) throw new Error("AI_KEY_ROW_INVALID");
  return {
    credentialId: row.id,
    provider,
    status,
    stateVersion: row.state_version,
    registeredAtMs: row.registered_at_ms,
    registeredByName: row.registered_by_name,
    confirmedAtMs: row.confirmed_at_ms,
    paidKeyConfirmedAtMs: row.paid_key_confirmed_at_ms,
    lastFailure: storedFailure(failureKind, failureAtMs),
  };
}

function selectStoredAiKeys(database: D1Database, condition: SqlFragment): D1PreparedStatement {
  return prepareSql(database, sql`SELECT credential.id, credential.provider, credential.status, credential.state_version,
      credential.registered_at_ms, user.name AS registered_by_name, credential.confirmed_at_ms, credential.paid_key_confirmed_at_ms,
      credential.last_failure_kind, credential.last_failure_at_ms
    FROM organization_ai_credentials AS credential LEFT JOIN user ON user.id = credential.registered_by_user_id
    WHERE ${condition}`);
}

export async function readStoredAiKeys(database: D1Database, organizationId: string): Promise<readonly StoredAiKey[]> {
  const { results } = await selectStoredAiKeys(database, sql`credential.organization_id = ${organizationId}`).all<StoredAiKeyRow>();
  return results.map(storedAiKey);
}

export interface AiKeySlot {
  readonly organizationId: string;
  readonly provider: AiKeyProvider;
}

export interface SealedAiKeyRecord {
  readonly identity: AiKeyIdentity;
  readonly status: AiKeyStatus;
  readonly stateVersion: number;
  readonly sealed: SealedAiKey;
}

interface SealedRow {
  readonly id: string;
  readonly organization_id: string;
  readonly provider: string;
  readonly status: string;
  readonly state_version: number;
  readonly ciphertext: string;
  readonly iv: string;
  readonly key_version: number;
}

function sealedAiKeyRecord(row: SealedRow): SealedAiKeyRecord {
  const { provider, status } = row;
  if (!isAiKeyProvider(provider) || !isOneOf(AI_KEY_STATUSES, status)) throw new Error("AI_KEY_ROW_INVALID");
  return {
    identity: { credentialId: row.id, organizationId: row.organization_id, provider },
    status,
    stateVersion: row.state_version,
    sealed: { ciphertext: row.ciphertext, iv: row.iv, keyVersion: row.key_version },
  };
}

function usableAiKeyExists({ organizationId, provider }: AiKeySlot): SqlFragment {
  return sql`EXISTS (SELECT 1 FROM organization_ai_credentials
    WHERE organization_id = ${organizationId} AND provider = ${provider} AND status = 'usable')`;
}

export async function isAiKeyUsable(database: D1Database, slot: AiKeySlot): Promise<boolean> {
  return await prepareSql(database, sql`SELECT ${usableAiKeyExists(slot)} AS usable`).first<number>("usable") === 1;
}

export function usableAiKeyGuardStatement(database: D1Database, guardId: string, slot: AiKeySlot): D1PreparedStatement {
  return prepareSql(database, sql`INSERT INTO ai_dispatch_transaction_guards (id, assertion)
    SELECT ${guardId}, CASE WHEN ${usableAiKeyExists(slot)} THEN 1 ELSE 0 END`);
}

async function readSealedAiKeys(database: D1Database, selection: SqlFragment): Promise<readonly SealedAiKeyRecord[]> {
  const { results } = await prepareSql(database, sql`SELECT id, organization_id, provider, status, state_version, ciphertext, iv, key_version
    FROM organization_ai_credentials WHERE ${selection}`).all<SealedRow>();
  return results.map(sealedAiKeyRecord);
}

export async function readSealedAiKey(database: D1Database, slot: AiKeySlot): Promise<SealedAiKeyRecord | null> {
  const [record] = await readSealedAiKeys(database, sql`organization_id = ${slot.organizationId} AND provider = ${slot.provider}`);
  return record ?? null;
}

export function readOutdatedAiKeys(database: D1Database, writeVersion: number, limit: number): Promise<readonly SealedAiKeyRecord[]> {
  return readSealedAiKeys(database, sql`key_version <> ${writeVersion} ORDER BY RANDOM() LIMIT ${limit}`);
}

export async function readOldestAiKey(database: D1Database, keyVersion: number): Promise<SealedAiKeyRecord | null> {
  const [record] = await readSealedAiKeys(database, sql`key_version = ${keyVersion} ORDER BY registered_at_ms, id LIMIT 1`);
  return record ?? null;
}

type AiKeyAuditAction = "registered" | "replaced" | "rechecked" | "deleted" | "marked_needs_check";

interface AiKeyAuditEntry {
  readonly action: AiKeyAuditAction;
  readonly credentialId: string;
  readonly actorUserId: string | null;
  readonly nowEpochMs: number;
  readonly outcome?: AiKeyRecheck["outcome"];
}

function auditStatement(database: D1Database, entry: AiKeyAuditEntry, condition: SqlFragment = sql`1`): D1PreparedStatement {
  return prepareSql(database, sql`INSERT INTO audit_logs (id, organization_id, actor_user_id, action, target_type, target_id, result, created_at_ms)
    SELECT ${crypto.randomUUID()}, organization_id, ${entry.actorUserId}, ${`ai_key.${entry.action}`}, 'organization_ai_credential', id,
      json_patch(json_object('provider', provider), json_object('outcome', ${entry.outcome ?? null})), ${entry.nowEpochMs}
    FROM organization_ai_credentials WHERE id = ${entry.credentialId} AND ${condition}`);
}

async function commitWhen<Row>(
  database: D1Database,
  condition: SqlFragment,
  writes: readonly D1PreparedStatement[],
): Promise<readonly D1Result<Row>[] | null> {
  const guardId = crypto.randomUUID();
  try {
    return await database.batch<Row>([
      prepareSql(database, sql`INSERT INTO tenant_transaction_guards (id, assertion) SELECT ${guardId}, CASE WHEN ${condition} THEN 1 ELSE 0 END`),
      prepareSql(database, sql`DELETE FROM tenant_transaction_guards WHERE id = ${guardId}`),
      ...writes,
    ]);
  } catch (error) {
    if (isAuthorizationGuardFailure(error)) return null;
    throw error;
  }
}

async function commitThenRead(
  database: D1Database,
  condition: SqlFragment,
  writes: readonly D1PreparedStatement[],
  credentialId: string,
): Promise<StoredAiKey | null> {
  const results = await commitWhen<StoredAiKeyRow>(database, condition, [...writes, selectStoredAiKeys(database, sql`credential.id = ${credentialId}`)]);
  if (results === null) return null;
  const row = results.at(-1)?.results[0];
  if (row === undefined) throw new Error("AI_KEY_COMMIT_RESULT_INVALID");
  return storedAiKey(row);
}

export interface AiKeyVersion {
  readonly credentialId: string;
  readonly stateVersion: number;
}

function slotHolds(slot: AiKeySlot, expected: AiKeyVersion | null): SqlFragment {
  if (expected === null) {
    return sql`NOT EXISTS (SELECT 1 FROM organization_ai_credentials
      WHERE organization_id = ${slot.organizationId} AND provider = ${slot.provider})`;
  }
  return sql`EXISTS (SELECT 1 FROM organization_ai_credentials WHERE id = ${expected.credentialId}
    AND organization_id = ${slot.organizationId} AND provider = ${slot.provider} AND state_version = ${expected.stateVersion})`;
}

export interface AiKeyRegistration {
  readonly actor: AiKeyActor;
  readonly provider: AiKeyProvider;
  readonly expected: AiKeyVersion | null;
  readonly credentialId: string;
  readonly sealed: SealedAiKey;
  readonly nowEpochMs: number;
}

export function commitAiKeyRegistration(database: D1Database, registration: AiKeyRegistration): Promise<StoredAiKey | null> {
  const { actor, provider, expected, credentialId, sealed, nowEpochMs } = registration;
  const slot = { organizationId: actor.organizationId, provider };
  const insert = prepareSql(database, sql`INSERT INTO organization_ai_credentials
    (id, organization_id, provider, ciphertext, iv, key_version, status, state_version, registered_by_user_id,
      registered_at_ms, confirmed_at_ms, paid_key_confirmed_at_ms)
    VALUES (${credentialId}, ${actor.organizationId}, ${provider}, ${sealed.ciphertext}, ${sealed.iv}, ${sealed.keyVersion},
      'usable', 1, ${actor.userId}, ${nowEpochMs}, ${nowEpochMs}, ${provider === "google" ? nowEpochMs : null})`);
  return commitThenRead(database, sql`${actorIsOwner(actor, nowEpochMs, "active")} AND ${slotHolds(slot, expected)}`, [
    ...(expected === null ? [] : [prepareSql(database, sql`DELETE FROM organization_ai_credentials WHERE id = ${expected.credentialId}`)]),
    insert,
    auditStatement(database, { action: expected === null ? "registered" : "replaced", credentialId, actorUserId: actor.userId, nowEpochMs }),
  ], credentialId);
}

export interface AiKeyRecheck {
  readonly actor: AiKeyActor;
  readonly provider: AiKeyProvider;
  readonly expected: AiKeyVersion;
  readonly outcome: "confirmed" | "rejected";
  readonly nowEpochMs: number;
}

export function commitAiKeyRecheck(database: D1Database, recheck: AiKeyRecheck): Promise<StoredAiKey | null> {
  const { actor, provider, expected, outcome, nowEpochMs } = recheck;
  const change = outcome === "confirmed"
    ? sql`status = 'usable', confirmed_at_ms = MAX(confirmed_at_ms, ${nowEpochMs})`
    : sql`status = 'needs_check', last_failure_kind = 'key_rejected', last_failure_at_ms = ${nowEpochMs}`;
  const slot = { organizationId: actor.organizationId, provider };
  return commitThenRead(database, sql`${actorIsOwner(actor, nowEpochMs, "active")} AND ${slotHolds(slot, expected)}`, [
    prepareSql(database, sql`UPDATE organization_ai_credentials SET ${change}, state_version = state_version + 1 WHERE id = ${expected.credentialId}`),
    auditStatement(database, { action: "rechecked", credentialId: expected.credentialId, actorUserId: actor.userId, nowEpochMs, outcome }),
  ], expected.credentialId);
}

export interface AiKeyDeletion {
  readonly actor: AiKeyActor;
  readonly provider: AiKeyProvider;
  readonly credentialId: string;
  readonly nowEpochMs: number;
}

export async function commitAiKeyDeletion(database: D1Database, deletion: AiKeyDeletion): Promise<boolean> {
  const { actor, provider, credentialId, nowEpochMs } = deletion;
  const exists = sql`EXISTS (SELECT 1 FROM organization_ai_credentials
    WHERE id = ${credentialId} AND organization_id = ${actor.organizationId} AND provider = ${provider})`;
  const results = await commitWhen(database, sql`${actorIsOwner(actor, nowEpochMs, "active_or_suspended")} AND ${exists}`, [
    auditStatement(database, { action: "deleted", credentialId, actorUserId: actor.userId, nowEpochMs }),
    prepareSql(database, sql`DELETE FROM organization_ai_credentials WHERE id = ${credentialId}`),
  ]);
  return results !== null;
}

export interface AiKeyUseFailure {
  readonly credentialId: string;
  readonly kind: AiKeyFailureKind;
  readonly nowEpochMs: number;
}

export async function recordAiKeyFailure(database: D1Database, failure: AiKeyUseFailure): Promise<void> {
  const { credentialId, kind, nowEpochMs } = failure;
  const seen = sql`last_failure_kind = ${kind}, last_failure_at_ms = ${nowEpochMs}`;
  if (kind !== "key_rejected") {
    await prepareSql(database, sql`UPDATE organization_ai_credentials SET ${seen} WHERE id = ${credentialId} AND status = 'usable'`).run();
    return;
  }
  await database.batch([
    auditStatement(database, { action: "marked_needs_check", credentialId, actorUserId: null, nowEpochMs }, sql`status = 'usable'`),
    prepareSql(database, sql`UPDATE organization_ai_credentials SET ${seen}, status = 'needs_check', state_version = state_version + 1
      WHERE id = ${credentialId}`),
  ]);
}

export interface AiKeyPermissionCheck {
  readonly credentialId: string;
  readonly nowEpochMs: number;
  readonly minimumIntervalMs: number;
}

export async function claimAiKeyPermissionCheck(database: D1Database, check: AiKeyPermissionCheck): Promise<boolean> {
  const { credentialId, nowEpochMs, minimumIntervalMs } = check;
  const result = await prepareSql(database, sql`UPDATE organization_ai_credentials
    SET last_failure_kind = 'permission_denied', last_failure_at_ms = ${nowEpochMs}
    WHERE id = ${credentialId} AND status = 'usable' AND NOT (COALESCE(last_failure_kind, '') = 'permission_denied' AND last_failure_at_ms > ${nowEpochMs - minimumIntervalMs})`).run();
  return changedRows(result, "AI key permission check") === 1;
}

export interface AiKeyUseSuccess {
  readonly credentialId: string;
  readonly startedAtMs: number;
}

export async function clearAiKeyFailure(database: D1Database, { credentialId, startedAtMs }: AiKeyUseSuccess): Promise<void> {
  await prepareSql(database, sql`UPDATE organization_ai_credentials SET last_failure_kind = NULL, last_failure_at_ms = NULL
    WHERE id = ${credentialId} AND status = 'usable' AND last_failure_at_ms < ${startedAtMs}`).run();
}

export interface AiKeyReencryption {
  readonly credentialId: string;
  readonly fromKeyVersion: number;
  readonly sealed: SealedAiKey;
}

export async function commitAiKeyReencryption(database: D1Database, change: AiKeyReencryption): Promise<boolean> {
  const { credentialId, fromKeyVersion, sealed } = change;
  const result = await prepareSql(database, sql`UPDATE organization_ai_credentials
    SET ciphertext = ${sealed.ciphertext}, iv = ${sealed.iv}, key_version = ${sealed.keyVersion}
    WHERE id = ${credentialId} AND key_version = ${fromKeyVersion}`).run();
  return changedRows(result, "AI key reencryption") === 1;
}
