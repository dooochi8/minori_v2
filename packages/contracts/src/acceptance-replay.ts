import { ORGANIZATION_AI_KEY_UNAVAILABLE_CODE } from "./ai-keys.js";
import { EXTERNAL_AI_CONSENT_REQUIRED_CODE } from "./consent.js";
import { ORGANIZATION_COST_STOPPED_CODE } from "./cost-lines.js";
import { AI_FEATURE_SUSPENDED_CODE } from "./ops.js";

export const QUOTA_EXCEEDED_CODE = "QUOTA_EXCEEDED";

export const AI_ACCEPTANCE_REPLAY = {
  [QUOTA_EXCEEDED_CODE]: "returns_run",
  [AI_FEATURE_SUSPENDED_CODE]: "returns_run",
  [EXTERNAL_AI_CONSENT_REQUIRED_CODE]: "refused",
  [ORGANIZATION_AI_KEY_UNAVAILABLE_CODE]: "returns_run",
  [ORGANIZATION_COST_STOPPED_CODE]: "returns_run",
} as const satisfies Record<string, "returns_run" | "refused">;

export type AiAcceptanceRefusalCode = keyof typeof AI_ACCEPTANCE_REPLAY;
