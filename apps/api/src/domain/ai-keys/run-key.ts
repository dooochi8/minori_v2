import type { AiKeyFailureKind, AiKeyProvider } from "@minori/contracts";

import type { DispatchReady } from "../ai/dispatch-worker.js";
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
  const record = await readSealedAiKey(database, slot).catch((error: unknown) => {
    console.error(JSON.stringify({ event: "ai_keys.unreadable", provider: slot.provider }));
    throw error;
  });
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

type AiKeyUse = "succeeded" | AiKeyFailureKind;

function describeUse(result: ProviderResult): AiKeyUse | null {
  if (result.kind === "succeeded") return "succeeded";
  return result.kind === "permanent_failure" ? result.keyFailure ?? null : null;
}

async function recordUse({ database, now }: OrganizationAiKeyDependencies, { credentialId, openedAtMs }: OrganizationAiKey, use: AiKeyUse): Promise<void> {
  if (use === "succeeded") return clearAiKeyFailure(database, { credentialId, startedAtMs: openedAtMs });
  return recordAiKeyFailure(database, { credentialId, kind: use, nowEpochMs: now() });
}

async function recheckPermission({ database, confirmProviderApiKey, now }: OrganizationAiKeyDependencies, { credentialId, provider, apiKey }: OrganizationAiKey): Promise<void> {
  const claimed = await claimAiKeyPermissionCheck(database, { credentialId, nowEpochMs: now(), minimumIntervalMs: PERMISSION_CHECK_INTERVAL_MS });
  if (claimed && await confirmProviderApiKey(provider, apiKey) === "rejected") {
    await recordAiKeyFailure(database, { credentialId, kind: "key_rejected", nowEpochMs: now() });
  }
}

export function dispatchWithKeyUse(dependencies: OrganizationAiKeyDependencies, key: OrganizationAiKey, adapter: ProviderAdapter): DispatchReady {
  const reportingFailure = async (use: AiKeyUse, task: Promise<void>) => {
    try {
      await task;
    } catch {
      console.error(JSON.stringify({ event: "ai_keys.use_unrecorded", provider: key.provider, use }));
    }
  };
  return {
    kind: "ready",
    adapter,
    async recordResult(result) {
      const use = describeUse(result);
      if (use === null) return null;
      await reportingFailure(use, recordUse(dependencies, key, use));
      return use === "permission_denied" ? () => reportingFailure(use, recheckPermission(dependencies, key)) : null;
    },
  };
}
