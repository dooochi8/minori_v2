import type { AiKeyProvider } from "@minori/contracts";

import type { ProviderAdapter, ProviderResult } from "../ai/provider.js";
import {
  claimAiKeyPermissionCheck,
  clearAiKeyFailure,
  readSealedAiKey,
  recordAiKeyFailure,
  type AiKeySlot,
} from "./credentials.js";
import { AiKeyUndecryptableError, openProviderApiKey, type AiKeyringResolution, type ProviderApiKey } from "./encryption.js";
import type { ConfirmProviderApiKey } from "./provider-confirmation.js";

const PERMISSION_CHECK_INTERVAL_MS = 10 * 60 * 1_000;

export interface OrganizationAiKeyDependencies {
  readonly database: D1Database;
  readonly resolveKeyring: () => Promise<AiKeyringResolution>;
  readonly confirmProviderApiKey: ConfirmProviderApiKey;
  readonly now: () => number;
}

interface OrganizationAiKey {
  readonly credentialId: string;
  readonly provider: AiKeyProvider;
  readonly apiKey: ProviderApiKey;
  readonly openedAtMs: number;
}

export type OrganizationAiKeyResolution =
  | Readonly<{ kind: "ready"; key: OrganizationAiKey }>
  | Readonly<{ kind: "not_usable" }>
  | Readonly<{ kind: "undecryptable" }>;

function undecryptable(slot: AiKeySlot, cause: "keyring" | "credential"): OrganizationAiKeyResolution {
  console.error(JSON.stringify({ event: "ai_keys.undecryptable", provider: slot.provider, cause }));
  return { kind: "undecryptable" };
}

export async function openOrganizationAiKey(dependencies: OrganizationAiKeyDependencies, slot: AiKeySlot): Promise<OrganizationAiKeyResolution> {
  const { database, resolveKeyring, now } = dependencies;
  const openedAtMs = now();
  const record = await readSealedAiKey(database, slot);
  if (record?.status !== "usable") return { kind: "not_usable" };
  const resolution = await resolveKeyring();
  if (resolution.kind !== "ready") return undecryptable(slot, "keyring");
  try {
    const apiKey = await openProviderApiKey(resolution.keyring, record.identity, record.sealed);
    return { kind: "ready", key: { credentialId: record.identity.credentialId, provider: slot.provider, apiKey, openedAtMs } };
  } catch (error) {
    if (error instanceof AiKeyUndecryptableError) return undecryptable(slot, "credential");
    throw error;
  }
}

async function recordUse(dependencies: OrganizationAiKeyDependencies, key: OrganizationAiKey, result: ProviderResult): Promise<void> {
  const { database, confirmProviderApiKey, now } = dependencies;
  const { credentialId } = key;
  if (result.kind === "succeeded") return clearAiKeyFailure(database, { credentialId, startedAtMs: key.openedAtMs });
  if (result.kind !== "permanent_failure" || result.keyFailure === undefined) return;
  if (result.keyFailure !== "permission_denied") return recordAiKeyFailure(database, { credentialId, kind: result.keyFailure, nowEpochMs: now() });
  const claimed = await claimAiKeyPermissionCheck(database, { credentialId, nowEpochMs: now(), minimumIntervalMs: PERMISSION_CHECK_INTERVAL_MS });
  if (claimed && await confirmProviderApiKey(key.provider, key.apiKey) === "rejected") {
    await recordAiKeyFailure(database, { credentialId, kind: "key_rejected", nowEpochMs: now() });
  }
}

export function recordingKeyUse(dependencies: OrganizationAiKeyDependencies, key: OrganizationAiKey, adapter: ProviderAdapter): ProviderAdapter {
  return {
    ...adapter,
    async execute(request, signal) {
      const result = await adapter.execute(request, signal);
      try {
        await recordUse(dependencies, key, result);
      } catch {
        console.error(JSON.stringify({ event: "ai_keys.use_unrecorded", provider: key.provider }));
      }
      return result;
    },
  };
}
