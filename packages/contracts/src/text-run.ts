import { GEKI_OUTPUT_FIELDS, GEKI_SECTION_LABELS, gekiSectionText, parseGekiOutput } from "./geki.js";
import { decodeTextDraft, isTextFeatureId, TEXT_FEATURE_IDS, TEXT_FIELD_LABELS, TEXT_FIELDS, type TextFeatureId } from "./text-generation.js";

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

export interface TextResultSection {
  readonly field: string;
  readonly label: string;
  readonly value: string;
}

export type TextResultView =
  | { readonly kind: "sections"; readonly sections: readonly TextResultSection[] }
  | { readonly kind: "unreadable" };

const UNREADABLE_TEXT_RESULT: TextResultView = { kind: "unreadable" };

function textResultSections<Field extends string>(
  fields: readonly Field[],
  labels: { readonly [Key in Field]: string },
  draft: { readonly [Key in Field]: string } | null,
): TextResultView {
  if (draft === null) return UNREADABLE_TEXT_RESULT;
  return { kind: "sections", sections: fields.map((field) => ({ field, label: labels[field], value: draft[field] })) };
}

function gekiResultView(content: string): TextResultView {
  const output = parseGekiOutput(content);
  if (output.kind !== "draft") return UNREADABLE_TEXT_RESULT;
  const { draft } = output;
  return { kind: "sections", sections: GEKI_OUTPUT_FIELDS.map((field) => ({ field, label: GEKI_SECTION_LABELS[field], value: gekiSectionText(draft, field) })) };
}

export function textResultView(featureId: string, content: string): TextResultView {
  if (featureId === "geki") return gekiResultView(content);
  if (!isTextFeatureId(featureId)) return UNREADABLE_TEXT_RESULT;
  switch (featureId) {
    case "mail": return textResultSections(TEXT_FIELDS.mail, TEXT_FIELD_LABELS.mail, decodeTextDraft("mail", content));
    case "seisaku": return textResultSections(TEXT_FIELDS.seisaku, TEXT_FIELD_LABELS.seisaku, decodeTextDraft("seisaku", content));
    case "youroku": return textResultSections(TEXT_FIELDS.youroku, TEXT_FIELD_LABELS.youroku, decodeTextDraft("youroku", content));
  }
}
