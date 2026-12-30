import { GEKI_OUTPUT_FIELDS, GEKI_SECTION_LABELS, gekiScriptText, gekiSectionText } from "./geki.js";
import { OTAYORI_LETTER_FIELDS } from "./otayori.js";
import { decodeTextDraft, isTextFeatureId, TEXT_FIELD_LABELS, TEXT_FIELDS } from "./text-generation.js";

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
  const draft = decodeTextDraft("geki", content);
  if (draft === null) return UNREADABLE_TEXT_RESULT;
  return { kind: "sections", sections: GEKI_OUTPUT_FIELDS.map((field) => ({ field, label: GEKI_SECTION_LABELS[field], value: gekiSectionText(draft, field) })) };
}

function otayoriResultView(content: string): TextResultView {
  const draft = decodeTextDraft("otayori", content);
  const fields = draft?.event_details.trim() === "" ? TEXT_FIELDS.otayori.filter((field) => field !== "event_details") : TEXT_FIELDS.otayori;
  return textResultSections(fields, TEXT_FIELD_LABELS.otayori, draft);
}

export function textResultView(featureId: string, content: string): TextResultView {
  if (!isTextFeatureId(featureId)) return UNREADABLE_TEXT_RESULT;
  switch (featureId) {
    case "mail": return textResultSections(TEXT_FIELDS.mail, TEXT_FIELD_LABELS.mail, decodeTextDraft("mail", content));
    case "seisaku": return textResultSections(TEXT_FIELDS.seisaku, TEXT_FIELD_LABELS.seisaku, decodeTextDraft("seisaku", content));
    case "youroku": return textResultSections(TEXT_FIELDS.youroku, TEXT_FIELD_LABELS.youroku, decodeTextDraft("youroku", content));
    case "kotoba": return textResultSections(TEXT_FIELDS.kotoba, TEXT_FIELD_LABELS.kotoba, decodeTextDraft("kotoba", content));
    case "otayori": return otayoriResultView(content);
    case "geki": return gekiResultView(content);
  }
}

export function textResultCopyText(featureId: string, content: string): string | null {
  if (featureId === "geki") {
    const draft = decodeTextDraft("geki", content);
    return draft === null ? null : gekiScriptText(draft);
  }
  if (featureId === "otayori") {
    const draft = decodeTextDraft("otayori", content);
    return draft === null ? null : OTAYORI_LETTER_FIELDS.map((field) => draft[field]).filter((text) => text.trim() !== "").join("\n\n");
  }
  const view = textResultView(featureId, content);
  return view.kind === "sections" ? view.sections.map((section) => section.value).join("\n\n") : null;
}
