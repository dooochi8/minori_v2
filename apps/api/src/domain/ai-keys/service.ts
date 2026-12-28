import {
  AI_KEY_PROVIDERS,
  type AiKeyDeletionRequest,
  type AiKeyErrorCode,
  type AiKeyProvider,
  type AiKeyRecheckRequest,
  type AiKeyRegistrationRequest,
  type AiKeySettings,
  type ManagedAiKey,
} from "@minori/contracts";

import { readAiKeyAccess, type AiKeyActor } from "./actor.js";
import { reserveAiKeyAttempt, returnAiKeyAttempt, type AiKeyAttemptScope, type AiKeyAttemptSlot } from "./attempt-limits.js";
import {
  commitAiKeyDeletion,
  commitAiKeyRecheck,
  commitAiKeyRegistration,
  readSealedAiKey,
  readStoredAiKeys,
  type StoredAiKey,
} from "./credentials.js";
import { openProviderApiKey, ProviderApiKey, resolveAiKeyring, sealProviderApiKey, type AiKeyring } from "./encryption.js";
import type { ConfirmProviderApiKey } from "./provider-confirmation.js";

export class AiKeyError extends Error {
  constructor(readonly code: AiKeyErrorCode, readonly retryAfterSeconds?: number) {
    super(code);
    this.name = "AiKeyError";
  }
}

export type PasswordVerification = "verified" | "wrong" | "unavailable";

export interface AiKeyServiceDependencies {
  readonly bindings: Pick<CloudflareBindings, "DB" | "AUTH_SECRET">;
  readonly actor: AiKeyActor;
  readonly now: () => number;
  readonly confirmProviderApiKey: ConfirmProviderApiKey;
  readonly verifyPassword: (password: string) => Promise<PasswordVerification>;
}

function isoTime(epochMs: number): string {
  return new Date(epochMs).toISOString();
}

function managedAiKey(provider: AiKeyProvider, stored: StoredAiKey | undefined): ManagedAiKey {
  if (stored === undefined) return { provider, status: "unregistered" };
  return {
    provider,
    status: stored.status,
    credential_id: stored.credentialId,
    registered_at: isoTime(stored.registeredAtMs),
    registered_by_name: stored.registeredByName,
    confirmed_at: isoTime(stored.confirmedAtMs),
    paid_key_confirmed_at: stored.paidKeyConfirmedAtMs === null ? null : isoTime(stored.paidKeyConfirmedAtMs),
    last_failure: stored.lastFailure === null ? null : { kind: stored.lastFailure.kind, at: isoTime(stored.lastFailure.atMs) },
  };
}

export function createAiKeyService({ bindings, actor, now, confirmProviderApiKey, verifyPassword }: AiKeyServiceDependencies) {
  const database = bindings.DB;
  const { organizationId } = actor;

  async function memberAccess() {
    const access = await readAiKeyAccess(database, actor, now());
    if (access.kind === "session_ended") throw new AiKeyError("VERIFIED_SESSION_REQUIRED");
    if (access.kind === "no_membership") throw new AiKeyError("ORGANIZATION_NOT_FOUND");
    return access;
  }

  async function requireOwner(): Promise<Readonly<{ organizationActive: boolean }>> {
    const access = await memberAccess();
    if (access.role !== "owner") throw new AiKeyError("AI_KEY_OWNER_REQUIRED");
    return access;
  }

  async function requireOwnerOfActiveOrganization(): Promise<void> {
    const { organizationActive } = await requireOwner();
    if (!organizationActive) throw new AiKeyError("AI_KEY_REGISTRATION_CLOSED");
  }

  async function requireKeyring(): Promise<AiKeyring> {
    const resolution = await resolveAiKeyring(bindings);
    if (resolution.kind !== "ready") throw new AiKeyError("AI_KEY_REGISTRATION_CLOSED");
    return resolution.keyring;
  }

  async function readKey(provider: AiKeyProvider): Promise<StoredAiKey | undefined> {
    return (await readStoredAiKeys(database, organizationId)).find((stored) => stored.provider === provider);
  }

  async function requireExpectedKey(provider: AiKeyProvider, expectedCredentialId: string): Promise<StoredAiKey> {
    const stored = await readKey(provider);
    if (stored?.credentialId !== expectedCredentialId) throw new AiKeyError("AI_KEY_CHANGED");
    return stored;
  }

  async function reserveAttempt(scope: AiKeyAttemptScope, subjectId: string, refusal: AiKeyErrorCode): Promise<AiKeyAttemptSlot> {
    const reservation = await reserveAiKeyAttempt(database, { scope, subjectId, secret: bindings.AUTH_SECRET, nowEpochMs: now() });
    if (!reservation.allowed) throw new AiKeyError(refusal, reservation.retryAfterSeconds);
    return reservation.slot;
  }

  async function requirePassword(password: string): Promise<void> {
    const slot = await reserveAttempt("password", actor.userId, "REAUTHENTICATION_LIMITED");
    const verification = await verifyPassword(password);
    if (verification === "wrong") throw new AiKeyError("REAUTHENTICATION_FAILED");
    await returnAiKeyAttempt(database, slot);
    if (verification === "unavailable") throw new AiKeyError("REAUTHENTICATION_UNAVAILABLE");
  }

  async function confirmWithProvider(provider: AiKeyProvider, apiKey: ProviderApiKey): Promise<"confirmed" | "rejected"> {
    await reserveAttempt("confirmation", organizationId, "AI_KEY_CONFIRMATION_LIMITED");
    const confirmation = await confirmProviderApiKey(provider, apiKey);
    if (confirmation === "unconfirmed") throw new AiKeyError("AI_KEY_UNCONFIRMED");
    return confirmation;
  }

  async function refuseUncommitted(requireAccess: () => Promise<unknown>): Promise<never> {
    await requireAccess();
    throw new AiKeyError("AI_KEY_CHANGED");
  }

  return {
    async read(): Promise<AiKeySettings> {
      const access = await memberAccess();
      const stored = await readStoredAiKeys(database, organizationId);
      const storedFor = (provider: AiKeyProvider) => stored.find((key) => key.provider === provider);
      if (access.role === "member") {
        return {
          organization_id: organizationId,
          view: "member",
          providers: AI_KEY_PROVIDERS.map((provider) => ({ provider, usable: storedFor(provider)?.status === "usable" })),
        };
      }
      return {
        organization_id: organizationId,
        view: "manager",
        can_change: access.role === "owner",
        registration_open: access.organizationActive && (await resolveAiKeyring(bindings)).kind === "ready",
        providers: AI_KEY_PROVIDERS.map((provider) => managedAiKey(provider, storedFor(provider))),
      };
    },

    async register(provider: AiKeyProvider, request: AiKeyRegistrationRequest): Promise<ManagedAiKey> {
      await requireOwnerOfActiveOrganization();
      const keyring = await requireKeyring();
      const current = request.expected_credential_id === null
        ? await readKey(provider)
        : await requireExpectedKey(provider, request.expected_credential_id);
      if (request.expected_credential_id === null && current !== undefined) throw new AiKeyError("AI_KEY_CHANGED");
      await requirePassword(request.password);
      const apiKey = new ProviderApiKey(request.api_key);
      if (await confirmWithProvider(provider, apiKey) === "rejected") throw new AiKeyError("AI_KEY_REJECTED");
      const credentialId = crypto.randomUUID();
      const committed = await commitAiKeyRegistration(database, {
        actor,
        provider,
        expected: current ?? null,
        credentialId,
        sealed: await sealProviderApiKey(keyring, { credentialId, organizationId, provider }, apiKey),
        nowEpochMs: now(),
      });
      if (!committed) return refuseUncommitted(requireOwnerOfActiveOrganization);
      return managedAiKey(provider, await readKey(provider));
    },

    async recheck(provider: AiKeyProvider, request: AiKeyRecheckRequest): Promise<ManagedAiKey> {
      await requireOwnerOfActiveOrganization();
      const keyring = await requireKeyring();
      const current = await requireExpectedKey(provider, request.expected_credential_id);
      const sealed = await readSealedAiKey(database, current.credentialId);
      if (sealed === null) throw new AiKeyError("AI_KEY_CHANGED");
      const apiKey = await openProviderApiKey(keyring, { credentialId: current.credentialId, organizationId, provider }, sealed);
      const outcome = await confirmWithProvider(provider, apiKey);
      const committed = await commitAiKeyRecheck(database, { actor, provider, expected: current, outcome, nowEpochMs: now() });
      if (!committed) return refuseUncommitted(requireOwnerOfActiveOrganization);
      return managedAiKey(provider, await readKey(provider));
    },

    async remove(provider: AiKeyProvider, request: AiKeyDeletionRequest): Promise<ManagedAiKey> {
      await requireOwner();
      await requireExpectedKey(provider, request.expected_credential_id);
      await requirePassword(request.password);
      const committed = await commitAiKeyDeletion(database, {
        actor, provider, credentialId: request.expected_credential_id, nowEpochMs: now(),
      });
      if (!committed) return refuseUncommitted(requireOwner);
      return managedAiKey(provider, undefined);
    },
  };
}
