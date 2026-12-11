import { parseGekiOutput } from "./geki.js";
import { decodeTextDraft, TEXT_FEATURE_IDS, type TextFeatureId } from "./text-generation.js";

export const TEXT_RUN_FEATURE_IDS = [...TEXT_FEATURE_IDS, "geki"] as const;
export type TextRunFeatureId = (typeof TEXT_RUN_FEATURE_IDS)[number];

export function isTextRunFeatureId(value: unknown): value is TextRunFeatureId {
  return typeof value === "string" && TEXT_RUN_FEATURE_IDS.some((id) => id === value);
}

function isTextFeature(featureId: TextRunFeatureId): featureId is TextFeatureId {
  return TEXT_FEATURE_IDS.some((id) => id === featureId);
}

export function isTextRunResult(featureId: TextRunFeatureId, text: string): boolean {
  if (isTextFeature(featureId)) return decodeTextDraft(featureId, text) !== null;
  return parseGekiOutput(text).kind === "draft";
}
