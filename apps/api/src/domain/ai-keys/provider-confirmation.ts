import { isRecord, type AiKeyProvider } from "@minori/contracts";

import { readBoundedBytes } from "../../platform/bounded-bytes.js";
import type { ProviderApiKey } from "./encryption.js";

export type AiKeyConfirmation = "confirmed" | "rejected" | "unconfirmed";

export type ProviderFetch = (url: string, init: RequestInit) => Promise<Response>;

export type ConfirmProviderApiKey = (provider: AiKeyProvider, apiKey: ProviderApiKey) => Promise<AiKeyConfirmation>;

const CONFIRMATION_TIMEOUT_MS = 10_000;
const CONFIRMATION_RESPONSE_MAX_BYTES = 256 * 1024;

interface ModelListEndpoint {
  readonly url: string;
  readonly headers: (apiKey: ProviderApiKey) => Readonly<Record<string, string>>;
  readonly modelListKey: "data" | "models";
  readonly isKeyRejection: (status: number, error: Readonly<Record<string, unknown>>) => boolean;
}

function googleErrorReasons(error: Readonly<Record<string, unknown>>): readonly unknown[] {
  return Array.isArray(error.details) ? error.details.filter(isRecord).map((detail) => detail.reason) : [];
}

const MODEL_LIST_ENDPOINTS: Readonly<Record<AiKeyProvider, ModelListEndpoint>> = {
  anthropic: {
    url: "https://api.anthropic.com/v1/models?limit=1",
    headers: (apiKey) => ({ "x-api-key": apiKey.revealForProviderRequest(), "anthropic-version": "2023-06-01" }),
    modelListKey: "data",
    isKeyRejection: (status, error) =>
      (status === 401 && error.type === "authentication_error") || (status === 403 && error.type === "permission_error"),
  },
  google: {
    url: "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1",
    headers: (apiKey) => ({ "x-goog-api-key": apiKey.revealForProviderRequest() }),
    modelListKey: "models",
    isKeyRejection: (status, error) =>
      (status === 401 && error.status === "UNAUTHENTICATED") || (status === 403 && error.status === "PERMISSION_DENIED") ||
      ([400, 401, 403].includes(status) && googleErrorReasons(error).some((reason) => typeof reason === "string" && reason.startsWith("API_KEY_"))),
  },
};

async function readJson(response: Response): Promise<unknown> {
  if (response.body === null) return null;
  const bytes = await readBoundedBytes(response.body, CONFIRMATION_RESPONSE_MAX_BYTES);
  return bytes === null ? null : JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
}

function classify(endpoint: ModelListEndpoint, status: number, body: unknown): AiKeyConfirmation {
  if (!isRecord(body)) return "unconfirmed";
  if (status === 200) return Array.isArray(body[endpoint.modelListKey]) ? "confirmed" : "unconfirmed";
  return isRecord(body.error) && endpoint.isKeyRejection(status, body.error) ? "rejected" : "unconfirmed";
}

function reportUnconfirmed(provider: AiKeyProvider, status: number | null): void {
  console.warn(JSON.stringify({ event: "ai_keys.unconfirmed", provider, status }));
}

export function createProviderKeyConfirmation(fetchProvider: ProviderFetch, timeoutMs = CONFIRMATION_TIMEOUT_MS): ConfirmProviderApiKey {
  return async (provider, apiKey) => {
    const endpoint = MODEL_LIST_ENDPOINTS[provider];
    let status: number | null = null;
    try {
      const response = await fetchProvider(endpoint.url, {
        method: "GET",
        headers: endpoint.headers(apiKey),
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
      });
      status = response.status;
      const confirmation = classify(endpoint, status, await readJson(response));
      if (confirmation === "unconfirmed") reportUnconfirmed(provider, status);
      return confirmation;
    } catch {
      reportUnconfirmed(provider, status);
      return "unconfirmed";
    }
  };
}
