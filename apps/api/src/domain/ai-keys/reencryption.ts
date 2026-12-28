import { prepareSql, sql } from "../retention/sql.js";
import { commitAiKeyReencryption, readOldestAiKey, readOutdatedAiKeys, type SealedAiKeyRecord } from "./credentials.js";
import { AiKeyUndecryptableError, openProviderApiKey, sealProviderApiKey, type AiKeyring, type AiKeyringResolution, type ProviderApiKey } from "./encryption.js";

const AI_KEY_REENCRYPTION_LIMIT = 10;

export interface AiKeyReencryptionSummary {
  readonly reencrypted: number;
  readonly undecryptable: number;
  readonly remaining: number;
}

async function openRecord(keyring: AiKeyring, record: SealedAiKeyRecord): Promise<ProviderApiKey | null> {
  try {
    return await openProviderApiKey(keyring, record.identity, record.sealed);
  } catch (error) {
    if (error instanceof AiKeyUndecryptableError) return null;
    throw error;
  }
}

async function countRows(database: D1Database, writeVersion: number | null): Promise<number> {
  const row = await prepareSql(database, sql`SELECT COUNT(*) AS total FROM organization_ai_credentials
    WHERE ${writeVersion} IS NULL OR key_version <> ${writeVersion}`).first<{ total: number }>();
  if (row === null) throw new Error("AI_KEY_COUNT_INVALID");
  return row.total;
}

export async function reencryptOutdatedAiKeys(
  database: D1Database,
  resolution: AiKeyringResolution,
): Promise<AiKeyReencryptionSummary> {
  if (resolution.kind === "invalid") throw new Error("AI_KEY_ENCRYPTION_KEY_INVALID");
  if (resolution.kind === "missing") {
    if (await countRows(database, null) > 0) throw new Error("AI_KEY_ENCRYPTION_KEY_MISSING");
    return { reencrypted: 0, undecryptable: 0, remaining: 0 };
  }
  const { keyring } = resolution;
  const oldestCurrent = await readOldestAiKey(database, keyring.writeVersion);
  if (oldestCurrent !== null && await openRecord(keyring, oldestCurrent) === null) {
    return { reencrypted: 0, undecryptable: 1, remaining: await countRows(database, keyring.writeVersion) };
  }
  let undecryptable = 0;
  let reencrypted = 0;
  for (const record of await readOutdatedAiKeys(database, keyring.writeVersion, AI_KEY_REENCRYPTION_LIMIT)) {
    const apiKey = await openRecord(keyring, record);
    if (apiKey === null) {
      undecryptable += 1;
      continue;
    }
    const sealed = await sealProviderApiKey(keyring, record.identity, apiKey);
    const change = { credentialId: record.identity.credentialId, fromKeyVersion: record.sealed.keyVersion, sealed };
    if (await commitAiKeyReencryption(database, change)) reencrypted += 1;
  }
  return { reencrypted, undecryptable, remaining: await countRows(database, keyring.writeVersion) };
}
