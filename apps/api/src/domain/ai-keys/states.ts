import {
  AI_KEY_STATUSES,
  isAiKeyProvider,
  isOneOf,
  isRecord,
  type AiKeyProvider,
  type AiKeyStatus,
  type OpsAiKeyStatuses,
} from "@minori/contracts";

import { parseJsonArray } from "../json-array.js";

export const AI_KEY_STATES_JSON_COLUMN = `(SELECT json_group_array(json_object(
    'provider', credential.provider, 'status', credential.status, 'failing', credential.last_failure_kind IS NOT NULL))
   FROM organization_ai_credentials AS credential
  WHERE credential.organization_id = organization.id)`;

export interface AiKeyState {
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

export function parseAiKeyStates(json: string): readonly AiKeyState[] | null {
  const entries = parseJsonArray(json);
  if (entries === null) return null;
  const states = entries.map(aiKeyState).filter((state) => state !== null);
  return states.length === entries.length ? states : null;
}

export function readAiKeyStatuses(json: string): OpsAiKeyStatuses | null {
  const states = parseAiKeyStates(json);
  if (states === null) return null;
  const statusOf = (provider: AiKeyProvider) => states.find((state) => state.provider === provider)?.status ?? "unregistered";
  return { anthropic: statusOf("anthropic"), google: statusOf("google") };
}
