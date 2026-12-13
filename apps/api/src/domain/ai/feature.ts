export const AI_FEATURE_IDS = ["mail", "seisaku", "nurie", "illust", "youroku", "geki"] as const;

export type AiFeatureId = (typeof AI_FEATURE_IDS)[number];

export function isAiFeatureId(value: unknown): value is AiFeatureId {
  return typeof value === "string" && AI_FEATURE_IDS.some((featureId) => featureId === value);
}
