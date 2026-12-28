import { isAiKeyProvider } from "@minori/contracts";

import { prepareSql, sql } from "../retention/sql.js";
import { commitAiKeyReencryption } from "./credentials.js";
import { AiKeyUndecryptableError, openProviderApiKey, resolveAiKeyring, sealProviderApiKey, type AiKeyring } from "./encryption.js";

export const AI_KEY_REENCRYPTION_LIMIT = 200;

interface OutdatedRow {
  readonly id: string;
  readonly organization_id: string;
  readonly provider: string;
  readonly ciphertext: string;
  readonly iv: string;
  readonly key_version: number;
}

export interface AiKeyReencryptionSummary {
  readonly reencrypted: number;
  readonly undecryptable: number;
  readonly remaining: number;
}

type RowOutcome = "reencrypted" | "undecryptable" | "changed_elsewhere";

async function reencryptRow(database: D1Database, keyring: AiKeyring, row: OutdatedRow): Promise<RowOutcome> {
  if (!isAiKeyProvider(row.provider)) throw new Error("AI_KEY_ROW_INVALID");
  const identity = { credentialId: row.id, organizationId: row.organization_id, provider: row.provider };
  try {
    const apiKey = await openProviderApiKey(keyring, identity, { ciphertext: row.ciphertext, iv: row.iv, keyVersion: row.key_version });
    const sealed = await sealProviderApiKey(keyring, identity, apiKey);
    const applied = await commitAiKeyReencryption(database, { credentialId: row.id, fromKeyVersion: row.key_version, sealed });
    return applied ? "reencrypted" : "changed_elsewhere";
  } catch (error) {
    if (error instanceof AiKeyUndecryptableError) return "undecryptable";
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
  bindings: object,
  limit: number = AI_KEY_REENCRYPTION_LIMIT,
): Promise<AiKeyReencryptionSummary> {
  const resolution = await resolveAiKeyring(bindings);
  if (resolution.kind === "invalid") throw new Error("AI_KEY_ENCRYPTION_KEY_INVALID");
  if (resolution.kind === "missing") {
    if (await countRows(database, null) > 0) throw new Error("AI_KEY_ENCRYPTION_KEY_MISSING");
    return { reencrypted: 0, undecryptable: 0, remaining: 0 };
  }
  const { keyring } = resolution;
  const { results } = await prepareSql(database, sql`SELECT id, organization_id, provider, ciphertext, iv, key_version
    FROM organization_ai_credentials WHERE key_version <> ${keyring.writeVersion}
    ORDER BY key_version DESC, id LIMIT ${limit}`).all<OutdatedRow>();
  const outcomes: RowOutcome[] = [];
  for (const row of results) outcomes.push(await reencryptRow(database, keyring, row));
  return {
    reencrypted: outcomes.filter((outcome) => outcome === "reencrypted").length,
    undecryptable: outcomes.filter((outcome) => outcome === "undecryptable").length,
    remaining: await countRows(database, keyring.writeVersion),
  };
}
