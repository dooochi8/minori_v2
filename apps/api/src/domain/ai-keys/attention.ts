import {
  AI_KEY_STATUSES,
  isAiKeyProvider,
  isCore6FeatureId,
  isOneOf,
  isRecord,
  type AiKeyProvider,
  type AiKeyStatus,
  type Core6FeatureId,
  type OrganizationAiKeyAttention,
} from "@minori/contracts";

import { parseJsonArray } from "../json-array.js";

export type FeatureKeyProviders = Readonly<Partial<Record<Core6FeatureId, AiKeyProvider>>>;

export const AI_KEY_STATES_JSON_COLUMN = `(SELECT json_group_array(json_object(
    'provider', credential.provider, 'status', credential.status, 'failing', credential.last_failure_kind IS NOT NULL))
   FROM organization_ai_credentials AS credential
  WHERE credential.organization_id = organization.id)`;

interface AiKeyState {
  readonly provider: AiKeyProvider;
  readonly status: AiKeyStatus;
  readonly failing: boolean;
}

function aiKeyState(value: unknown): AiKeyState | null {
  if (!isRecord(value)) return null;
  const { provider, status, failing } = value;
  if (!isAiKeyProvider(provider) || !isOneOf(AI_KEY_STATUSES, status) || !(failing === 0 || failing === 1)) return null;
  return { provider, status, failing: failing === 1 };
}

export function readAiKeyAttention(
  json: string,
  featureKeyProviders: FeatureKeyProviders,
  canChangeKeys: boolean,
): OrganizationAiKeyAttention | null {
  const entries = parseJsonArray(json);
  if (entries === null) return null;
  const states = entries.map(aiKeyState).filter((state) => state !== null);
  if (states.length !== entries.length) return null;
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
