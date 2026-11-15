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

export type TextDraftFields = Readonly<Record<string, string>>;
const TEXT_DRAFT_FIELD_MAX_CHARACTERS = 4096;
function parseTextDraftJson(text: string): unknown {
  if (new TextEncoder().encode(text).byteLength > TEXT_CONTENT_MAX_BYTES) return null;
  try { return JSON.parse(text); } catch { return null; }
}
function textDraftFieldsOf(featureId: TextFeatureId, value: unknown): TextDraftFields | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const fields = TEXT_FIELDS[featureId];
  if (Object.keys(value).length !== fields.length) return null;
  const parsed: Record<string, string> = {};
  for (const field of fields) {
    const fieldValue: unknown = Object.hasOwn(value, field) ? Reflect.get(value, field) : undefined;
    if (typeof fieldValue !== "string" || [...fieldValue].length > TEXT_DRAFT_FIELD_MAX_CHARACTERS) return null;
    parsed[field] = fieldValue;
  }
  return parsed;
}
function isTextDraft<F extends TextFeatureId>(featureId: F, value: unknown): value is TextDraftByFeature[F] {
  return textDraftFieldsOf(featureId, value) !== null;
}
export function decodeTextDraft<F extends TextFeatureId>(featureId: F, text: string): TextDraftByFeature[F] | null {
  const value = parseTextDraftJson(text);
  return isTextDraft(featureId, value) ? value : null;
}
export function decodeTextDraftFields(featureId: TextFeatureId, text: string): TextDraftFields | null {
  return textDraftFieldsOf(featureId, parseTextDraftJson(text));
}
export function encodeTextDraft<F extends TextFeatureId>(featureId: F, draft: TextDraftByFeature[F]): string {
  const text = JSON.stringify(draft);
  if (decodeTextDraft(featureId, text) === null) throw new Error("INVALID_TEXT_DRAFT");
  return text;
}
export interface TextDocument { readonly id: string; readonly artifact_id: string; readonly organization_id: string; readonly user_id: string; readonly feature_id: TextFeatureId; readonly revision: number; readonly text: string }
export interface TextVersion { readonly version: number; readonly text: string; readonly saved_at: string }
export type TextShareVisibility = "organization" | "administrators";
