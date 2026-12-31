import { GEKI_OUTPUT_FIELDS, GEKI_SECTION_LABELS, gekiScriptText, gekiSectionText } from "./geki.js";
import {
  decodeTextDraft,
  decodeTextDraftFields,
  isTextFeatureId,
  isTextFieldFeatureId,
  TEXT_BLANK_FIELDS,
  TEXT_COPY_HEADINGS,
  TEXT_FIELD_LABELS,
  TEXT_STAFF_ONLY_FIELDS,
  type TextFieldFeatureId,
} from "./text-generation.js";

export interface TextResultSection {
  readonly field: string;
  readonly label: string;
  readonly value: string;
}

export type TextResultView =
  | { readonly kind: "sections"; readonly sections: readonly TextResultSection[] }
  | { readonly kind: "unreadable" };

const UNREADABLE_TEXT_RESULT: TextResultView = { kind: "unreadable" };

function gekiDraftView(content: string): TextResultView {
  const draft = decodeTextDraft("geki", content);
  if (draft === null) return UNREADABLE_TEXT_RESULT;
  return { kind: "sections", sections: GEKI_OUTPUT_FIELDS.map((field) => ({ field, label: GEKI_SECTION_LABELS[field], value: gekiSectionText(draft, field) })) };
}

function textFieldsDraftView(featureId: TextFieldFeatureId, content: string): TextResultView {
  const draft = decodeTextDraftFields(featureId, content);
  if (draft === null) return UNREADABLE_TEXT_RESULT;
  const sections = Object.entries(TEXT_FIELD_LABELS[featureId]).flatMap(([field, label]) => {
    const value = draft[field];
    return value === undefined ? [] : [{ field, label, value }];
  });
  return { kind: "sections", sections };
}

export function textDraftView(featureId: string, content: string): TextResultView {
  if (!isTextFeatureId(featureId)) return UNREADABLE_TEXT_RESULT;
  return isTextFieldFeatureId(featureId) ? textFieldsDraftView(featureId, content) : gekiDraftView(content);
}

export function textResultView(featureId: string, content: string): TextResultView {
  const view = textDraftView(featureId, content);
  if (view.kind !== "sections" || !isTextFieldFeatureId(featureId)) return view;
  const mayBeBlank: readonly string[] = TEXT_BLANK_FIELDS[featureId];
  return { kind: "sections", sections: view.sections.filter(({ field, value }) => value.trim() !== "" || !mayBeBlank.includes(field)) };
}

export function textSectionsToHandOver(featureId: string, sections: readonly TextResultSection[]): readonly TextResultSection[] {
  if (!isTextFieldFeatureId(featureId)) return sections;
  const staffOnly: readonly string[] = TEXT_STAFF_ONLY_FIELDS[featureId];
  return sections.filter(({ field }) => !staffOnly.includes(field));
}

export function textHandOverText(featureId: string, sections: readonly TextResultSection[]): string {
  const withHeadings = isTextFieldFeatureId(featureId) && TEXT_COPY_HEADINGS[featureId] === "included";
  const handedOver = textSectionsToHandOver(featureId, sections);
  if (!withHeadings) return handedOver.map(({ value }) => value).join("\n\n");
  return handedOver.filter(({ value }) => value.trim() !== "").map(({ label, value }) => `■${label}\n${value}`).join("\n\n");
}

export function textResultCopyText(featureId: string, content: string): string | null {
  if (featureId === "geki") {
    const draft = decodeTextDraft("geki", content);
    return draft === null ? null : gekiScriptText(draft);
  }
  const view = textResultView(featureId, content);
  return view.kind === "sections" ? textHandOverText(featureId, view.sections) : null;
}
