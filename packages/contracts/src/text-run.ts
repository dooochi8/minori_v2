import { parseGekiOutput } from "./geki.js";
import { decodeTextDraft, isTextFeatureId, TEXT_FEATURE_IDS, type TextFeatureId } from "./text-generation.js";

export const TEXT_RUN_FEATURE_IDS = [...TEXT_FEATURE_IDS, "geki"] as const;
export type TextRunFeatureId = (typeof TEXT_RUN_FEATURE_IDS)[number];

export function isTextRunFeatureId(value: unknown): value is TextRunFeatureId {
  return typeof value === "string" && TEXT_RUN_FEATURE_IDS.some((id) => id === value);
}

const RUN_ONLY_RESULT_CHECKS: Readonly<Record<Exclude<TextRunFeatureId, TextFeatureId>, (text: string) => boolean>> = {
  geki: (text) => parseGekiOutput(text).kind === "draft",
};

export function isTextRunResult(featureId: TextRunFeatureId, text: string): boolean {
  return isTextFeatureId(featureId) ? decodeTextDraft(featureId, text) !== null : RUN_ONLY_RESULT_CHECKS[featureId](text);
}
