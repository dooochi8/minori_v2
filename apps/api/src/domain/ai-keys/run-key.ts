import type { AiKeyFailureKind, AiKeyProvider } from "@minori/contracts";

import type { DispatchWithFollowUp } from "../ai/dispatch-worker.js";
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

function describeUse(result: ProviderResult): "succeeded" | AiKeyFailureKind | null {
  if (result.kind === "succeeded") return "succeeded";
  return result.kind === "permanent_failure" ? result.keyFailure ?? null : null;
}

async function recordUse(dependencies: OrganizationAiKeyDependencies, key: OrganizationAiKey, use: "succeeded" | AiKeyFailureKind): Promise<void> {
  const { database, confirmProviderApiKey, now } = dependencies;
  const { credentialId } = key;
  if (use === "succeeded") return clearAiKeyFailure(database, { credentialId, startedAtMs: key.openedAtMs });
  await recordAiKeyFailure(database, { credentialId, kind: use, nowEpochMs: now() });
  if (use !== "permission_denied") return;
  const claimed = await claimAiKeyPermissionCheck(database, { credentialId, nowEpochMs: now(), minimumIntervalMs: PERMISSION_CHECK_INTERVAL_MS });
  if (claimed && await confirmProviderApiKey(key.provider, key.apiKey) === "rejected") {
    await recordAiKeyFailure(database, { credentialId, kind: "key_rejected", nowEpochMs: now() });
  }
}

export function dispatchWithKeyUse(dependencies: OrganizationAiKeyDependencies, key: OrganizationAiKey, adapter: ProviderAdapter): DispatchWithFollowUp {
  let use: ReturnType<typeof describeUse> = null;
  return {
    kind: "with_follow_up",
    adapter: {
      id: adapter.id,
      modelId: adapter.modelId,
      capabilities: adapter.capabilities,
      async execute(request, signal) {
        const result = await adapter.execute(request, signal);
        use = describeUse(result);
        return result;
      },
    },
    async afterDispatch() {
      if (use === null) return;
      try {
        await recordUse(dependencies, key, use);
      } catch {
        console.error(JSON.stringify({ event: "ai_keys.use_unrecorded", provider: key.provider, use }));
      }
    },
  };
}
