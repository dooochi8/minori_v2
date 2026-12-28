import type { AiKeyProvider } from "@minori/contracts";

import { decodeBase64, encodeBase64 } from "../../platform/base64.js";

const SECRET_NAME_PREFIX = "AI_KEY_ENCRYPTION_KEY";
const SECRET_NAME = /^AI_KEY_ENCRYPTION_KEY_V([1-9]\d{0,3})$/u;
const KEY_BYTES = 32;
const IV_BYTES = 12;
const ENCRYPTION_PURPOSE = "minori-v2/organization-ai-credential";
const HIDDEN_VALUE = "[hidden provider API key]";

export class ProviderApiKey {
  readonly #value: string;

  constructor(value: string) {
    this.#value = value;
  }

  revealForProviderRequest(): string {
    return this.#value;
  }

  toString(): string {
    return HIDDEN_VALUE;
  }

  toJSON(): string {
    return HIDDEN_VALUE;
  }
}

export interface AiKeyring {
  readonly writeVersion: number;
  readonly keys: ReadonlyMap<number, CryptoKey>;
}

export type AiKeyringResolution =
  | Readonly<{ kind: "ready"; keyring: AiKeyring }>
  | Readonly<{ kind: "missing" }>
  | Readonly<{ kind: "invalid" }>;

export interface AiKeyIdentity {
  readonly credentialId: string;
  readonly organizationId: string;
  readonly provider: AiKeyProvider;
}

export interface SealedAiKey {
  readonly ciphertext: string;
  readonly iv: string;
  readonly keyVersion: number;
}

export class AiKeyUndecryptableError extends Error {
  constructor() {
    super("AI_KEY_UNDECRYPTABLE");
    this.name = "AiKeyUndecryptableError";
  }
}

export async function resolveAiKeyring(bindings: CloudflareBindings): Promise<AiKeyringResolution> {
  const secrets = Object.entries(bindings).filter(([name]) => name.startsWith(SECRET_NAME_PREFIX));
  if (secrets.length === 0) return { kind: "missing" };
  const keys = new Map<number, CryptoKey>();
  const seen = new Set<string>();
  for (const [name, value] of secrets) {
    const version = Number(SECRET_NAME.exec(name)?.[1]);
    const bytes = typeof value === "string" ? decodeBase64(value) : null;
    if (!Number.isSafeInteger(version) || bytes?.byteLength !== KEY_BYTES || seen.has(value)) return { kind: "invalid" };
    seen.add(value);
    keys.set(version, await crypto.subtle.importKey("raw", bytes, "AES-GCM", false, ["encrypt", "decrypt"]));
  }
  return { kind: "ready", keyring: { writeVersion: Math.max(...keys.keys()), keys } };
}

function cipherParameters(identity: AiKeyIdentity, keyVersion: number, iv: Uint8Array<ArrayBuffer>): AesGcmParams {
  const boundTo = JSON.stringify([ENCRYPTION_PURPOSE, identity.organizationId, identity.provider, identity.credentialId, keyVersion]);
  return { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(boundTo) };
}

export async function sealProviderApiKey(keyring: AiKeyring, identity: AiKeyIdentity, apiKey: ProviderApiKey): Promise<SealedAiKey> {
  const key = keyring.keys.get(keyring.writeVersion);
  if (key === undefined) throw new Error("AI_KEY_WRITE_VERSION_UNAVAILABLE");
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const plaintext = new TextEncoder().encode(apiKey.revealForProviderRequest());
  const sealed = await crypto.subtle.encrypt(cipherParameters(identity, keyring.writeVersion, iv), key, plaintext);
  return { ciphertext: encodeBase64(new Uint8Array(sealed)), iv: encodeBase64(iv), keyVersion: keyring.writeVersion };
}

export async function openProviderApiKey(keyring: AiKeyring, identity: AiKeyIdentity, sealed: SealedAiKey): Promise<ProviderApiKey> {
  const key = keyring.keys.get(sealed.keyVersion);
  const iv = decodeBase64(sealed.iv);
  const ciphertext = decodeBase64(sealed.ciphertext);
  if (key === undefined || iv === null || ciphertext === null) throw new AiKeyUndecryptableError();
  try {
    const plaintext = await crypto.subtle.decrypt(cipherParameters(identity, sealed.keyVersion, iv), key, ciphertext);
    return new ProviderApiKey(new TextDecoder("utf-8", { fatal: true }).decode(plaintext));
  } catch {
    throw new AiKeyUndecryptableError();
  }
}
