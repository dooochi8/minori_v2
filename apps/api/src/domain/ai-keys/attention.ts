import {
  isCore6FeatureId,
  type AiKeyProvider,
  type Core6FeatureId,
  type OrganizationAiKeyAttention,
} from "@minori/contracts";

import { parseAiKeyStates } from "./states.js";

export type FeatureKeyProviders = Readonly<Partial<Record<Core6FeatureId, AiKeyProvider>>>;

export function readAiKeyAttention(
  json: string,
  featureKeyProviders: FeatureKeyProviders,
  canChangeKeys: boolean,
): OrganizationAiKeyAttention | null {
  const states = parseAiKeyStates(json);
  if (states === null) return null;
  const usable = states.filter((state) => state.status === "usable");
  return {
    blockedFeatureIds: Object.entries(featureKeyProviders)
      .filter(([, provider]) => !usable.some((state) => state.provider === provider))
      .map(([featureId]) => featureId)
      .filter(isCore6FeatureId)
      .sort(),
    failingProviders: canChangeKeys ? usable.filter((state) => state.failing).map((state) => state.provider).sort() : [],
  };
}
