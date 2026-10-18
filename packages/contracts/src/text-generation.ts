import type { MailReplyDraft } from "./mail-reply.js";
import type { SeisakuDraft } from "./seisaku.js";
import type { YourokuDraft } from "./youroku.js";

export const TEXT_FEATURE_IDS = ["mail", "seisaku", "youroku"] as const;
export type TextFeatureId = (typeof TEXT_FEATURE_IDS)[number];
export interface TextDraftByFeature { mail: MailReplyDraft; seisaku: SeisakuDraft; youroku: YourokuDraft }
export type TextDraft = TextDraftByFeature[TextFeatureId];
export const TEXT_CONTENT_MAX_BYTES = 256 * 1024;
export const TEXT_HTTP_MAX_BYTES = 512 * 1024;
export const TEXT_FIELDS = {
  mail: ["subject", "body"],
  seisaku: ["title", "materials", "preparation", "steps", "duration", "aim", "safety_notes", "how_to_play", "arrangement"],
  youroku: ["draft", "cautions", "revision_candidates"],
} as const;
export function isTextFeatureId(value: unknown): value is TextFeatureId {
  return typeof value === "string" && TEXT_FEATURE_IDS.some((id) => id === value);
}

// 編集中の空欄と空白も保持する。生成時の必須欄検査は各機能のexecutorが行う。
export function decodeTextDraft<F extends TextFeatureId>(featureId: F, text: string): TextDraftByFeature[F] | null {
  if (new TextEncoder().encode(text).byteLength > TEXT_CONTENT_MAX_BYTES) return null;
  let value: unknown;
  try { value = JSON.parse(text); } catch { return null; }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const fields = TEXT_FIELDS[featureId];
  if (Object.keys(record).length !== fields.length || !fields.every((field) => Object.hasOwn(record, field) && typeof record[field] === "string" && [...record[field]].length <= 4096)) return null;
  return record as unknown as TextDraftByFeature[F];
}
export function encodeTextDraft<F extends TextFeatureId>(featureId: F, draft: TextDraftByFeature[F]): string {
  const text = JSON.stringify(draft);
  if (decodeTextDraft(featureId, text) === null) throw new Error("INVALID_TEXT_DRAFT");
  return text;
}
export interface TextDocument { readonly id: string; readonly artifact_id: string; readonly organization_id: string; readonly user_id: string; readonly feature_id: TextFeatureId; readonly revision: number; readonly text: string }
export interface TextVersion { readonly version: number; readonly text: string; readonly saved_at: string }
export type TextShareVisibility = "organization" | "administrators";
