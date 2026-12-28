import type { ProviderApiKey } from "./encryption.js";

const ANTHROPIC_API_VERSION = "2026-10-21";

export function anthropicHeaders(apiKey: ProviderApiKey): Readonly<Record<string, string>> {
  return { "x-api-key": apiKey.revealForProviderRequest(), "anthropic-version": ANTHROPIC_API_VERSION };
}
