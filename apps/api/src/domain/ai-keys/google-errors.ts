import { isRecord } from "@minori/contracts";

export function googleErrorReasons(error: Readonly<Record<string, unknown>>): readonly string[] {
  if (!Array.isArray(error.details)) return [];
  return error.details.filter(isRecord).map((detail) => detail.reason).filter((reason) => typeof reason === "string");
}

export function hasGoogleKeyRejectionReason(error: Readonly<Record<string, unknown>>): boolean {
  return googleErrorReasons(error).some((reason) => reason.startsWith("API_KEY_"));
}
