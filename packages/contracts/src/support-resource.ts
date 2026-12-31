import { isOneOf } from "./record.js";

export const SUPPORT_RESOURCE_TYPES = ["ai_run", "shared_artifact", "organization_settings"] as const;
export type SupportResourceType = (typeof SUPPORT_RESOURCE_TYPES)[number];

export function isSupportResourceType(value: unknown): value is SupportResourceType {
  return isOneOf(SUPPORT_RESOURCE_TYPES, value);
}
