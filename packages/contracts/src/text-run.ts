import { EHON_BOOK_LABELS, EHON_BOOK_SECTIONS, EHON_BOOK_TEXT_FIELDS, EHON_NOTE_LABEL, type EhonBook, type EhonBookSection } from "./ehon.js";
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
  readonly link?: TextResultLink;
}

export interface TextResultLink {
  readonly label: string;
  readonly url: string;
}

export type TextResultView =
  | { readonly kind: "sections"; readonly sections: readonly TextResultSection[] }
  | { readonly kind: "unreadable" };

const EHON_NOTE_FIELD = "note";
const UNREADABLE_TEXT_RESULT: TextResultView = { kind: "unreadable" };

function gekiDraftView(content: string): TextResultView {
  const draft = decodeTextDraft("geki", content);
  if (draft === null) return UNREADABLE_TEXT_RESULT;
  return { kind: "sections", sections: GEKI_OUTPUT_FIELDS.map((field) => ({ field, label: GEKI_SECTION_LABELS[field], value: gekiSectionText(draft, field) })) };
}

export function ehonBookHeading(index: number): string {
  return `${index + 1}冊目`;
}

function ehonBookSection(field: EhonBookSection, book: EhonBook, index: number): TextResultSection {
  return {
    field,
    label: ehonBookHeading(index),
    value: EHON_BOOK_TEXT_FIELDS.filter((name) => book[name].trim() !== "").map((name) => `${EHON_BOOK_LABELS[name]}：${book[name]}`).join("\n"),
    link: { label: "確かめたページ", url: book.source_url },
  };
}

function ehonDraftView(content: string): TextResultView {
  const draft = decodeTextDraft("ehon", content);
  if (draft === null) return UNREADABLE_TEXT_RESULT;
  const note = draft.note.trim() === "" ? [] : [{ field: EHON_NOTE_FIELD, label: EHON_NOTE_LABEL, value: draft.note }];
  const books = EHON_BOOK_SECTIONS.flatMap((field, index) => {
    const book = draft.books[index];
    return book === undefined ? [] : [ehonBookSection(field, book, index)];
  });
  return { kind: "sections", sections: [...books, ...note] };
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
  if (isTextFieldFeatureId(featureId)) return textFieldsDraftView(featureId, content);
  return featureId === "ehon" ? ehonDraftView(content) : gekiDraftView(content);
}

export function textResultView(featureId: string, content: string): TextResultView {
  const view = textDraftView(featureId, content);
  if (view.kind !== "sections" || !isTextFieldFeatureId(featureId)) return view;
  const mayBeBlank: readonly string[] = TEXT_BLANK_FIELDS[featureId];
  return { kind: "sections", sections: view.sections.filter(({ field, value }) => value.trim() !== "" || !mayBeBlank.includes(field)) };
}

export function textSectionsToHandOver(featureId: string, sections: readonly TextResultSection[]): readonly TextResultSection[] {
  if (featureId === "ehon") return sections.filter(({ field }) => field !== EHON_NOTE_FIELD);
  if (!isTextFieldFeatureId(featureId)) return sections;
  const staffOnly: readonly string[] = TEXT_STAFF_ONLY_FIELDS[featureId];
  return sections.filter(({ field }) => !staffOnly.includes(field));
}

export function textSectionText({ value, link }: TextResultSection): string {
  return link === undefined ? value : [value, `${link.label}：${link.url}`].filter((line) => line !== "").join("\n");
}

export function textHandOverText(featureId: string, sections: readonly TextResultSection[]): string {
  const withHeadings = !isTextFieldFeatureId(featureId) || TEXT_COPY_HEADINGS[featureId] === "included";
  const handedOver = textSectionsToHandOver(featureId, sections);
  if (!withHeadings) return handedOver.map(textSectionText).join("\n\n");
  return handedOver.filter((section) => textSectionText(section).trim() !== "").map((section) => `■${section.label}\n${textSectionText(section)}`).join("\n\n");
}

export function textResultCopyText(featureId: string, content: string): string | null {
  if (featureId === "geki") {
    const draft = decodeTextDraft("geki", content);
    return draft === null ? null : gekiScriptText(draft);
  }
  const view = textResultView(featureId, content);
  return view.kind === "sections" ? textHandOverText(featureId, view.sections) : null;
}
