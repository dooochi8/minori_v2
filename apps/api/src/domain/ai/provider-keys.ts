import type { AiKeyProvider } from "@minori/contracts";

export const WORKER_PROVIDER_KEYS = {
  synthetic: null,
  claude: "anthropic",
  gemini: "google",
} as const satisfies Readonly<Record<string, AiKeyProvider | null>>;

export type WorkerProviderId = keyof typeof WORKER_PROVIDER_KEYS;

export function isWorkerProviderId(value: unknown): value is WorkerProviderId {
  return typeof value === "string" && Object.hasOwn(WORKER_PROVIDER_KEYS, value);
}

export function requiredAiKeyProvider(providerId: string): AiKeyProvider | null {
  return isWorkerProviderId(providerId) ? WORKER_PROVIDER_KEYS[providerId] : null;
}
