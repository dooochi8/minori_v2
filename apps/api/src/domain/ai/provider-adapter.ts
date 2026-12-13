import {
  normalizeProviderResult,
  type ProviderAdapter,
  type ProviderCapability,
  type ProviderRequest,
  type ProviderResult,
} from "./provider.js";

export { createGeminiImageAdapter } from "./gemini-image-adapter.js";
export type { GeminiImageAdapter, GeminiImageAdapterOptions } from "./gemini-image-adapter.js";
export { createGeminiTextAdapter } from "./gemini-text-adapter.js";
export type { GeminiTextAdapterOptions } from "./gemini-text-adapter.js";

export const PRODUCT_PROVIDER_FAMILIES = ["gemini", "claude"] as const;

export type ProductProviderFamily = (typeof PRODUCT_PROVIDER_FAMILIES)[number];

export type ProviderAdapterFamily = ProductProviderFamily | "mock";

export interface CiMockAdapterOptions {
  readonly modelId?: string;
  readonly capabilities?: readonly ProviderCapability[];
  readonly results?: readonly ProviderResult[];
}

const CI_MOCK_ID = "ci-mock";

export function createCiMockAdapter(options: CiMockAdapterOptions = {}): ProviderAdapter {
  const results = [...(options.results ?? [])];
  let cursor = 0;
  return {
    id: CI_MOCK_ID,
    modelId: options.modelId ?? CI_MOCK_ID,
    capabilities: new Set(options.capabilities ?? ["text"]),
    async execute(_request: ProviderRequest): Promise<ProviderResult> {
      const scripted = results[cursor];
      cursor += 1;
      if (scripted === undefined) {
        return { kind: "permanent_failure", errorCode: "provider_permanent_failure" };
      }
      return normalizeProviderResult(scripted);
    },
  };
}

export function createProviderAdapter(
  family: ProviderAdapterFamily,
  options: CiMockAdapterOptions = {},
): ProviderAdapter {
  if (family === "mock") return createCiMockAdapter(options);
  const modelId = options.modelId ?? "unconfigured";
  return {
    id: family,
    modelId,
    capabilities: new Set<ProviderCapability>(),
    async execute(_request: ProviderRequest): Promise<ProviderResult> {
      return { kind: "permanent_failure", errorCode: "provider_permanent_failure" };
    },
  };
}
