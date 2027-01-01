import { EHON_BOOK_LABELS, EHON_BOOK_SECTIONS, EHON_BOOK_TEXT_FIELDS, EHON_NOTE_LABEL, type EhonBook, type EhonBookSection, type EhonDraft } from "./ehon.js";
import { GEKI_OUTPUT_FIELDS, GEKI_SECTION_LABELS, gekiSectionText, type GekiScriptLike } from "./geki.js";
import { HATTATSU_CONSULTATION } from "./hattatsu.js";
import {
  decodeTextDraft,
  decodeTextDraftFields,
  isTextFeatureId,
  isTextFieldFeatureId,
  TEXT_BLANK_FIELDS,
  TEXT_COPY_HEADINGS,
  TEXT_FIELD_LABELS,
  TEXT_STAFF_ONLY_FIELDS,
  type TextFeatureId,
  type TextFieldFeatureId,
} from "./text-generation.js";

export interface TextResultSection {
  readonly field: string;
  readonly label: string;
  readonly value: string;
  readonly title?: string;
  readonly link?: TextResultLink;
}

export interface TextResultLink {
  readonly label: string;
  readonly url: string;
}

export type TextResultView =
  | { readonly kind: "sections"; readonly sections: readonly TextResultSection[] }
  | { readonly kind: "unreadable" };

export const TEXT_FIXED_SECTIONS: Readonly<Record<TextFieldFeatureId, TextResultSection | null>> = {
  mail: null,
  seisaku: null,
  youroku: null,
  kotoba: null,
  otayori: null,
  denwa: null,
  hiyari: null,
  asobi: null,
  hattatsu: HATTATSU_CONSULTATION,
};

const EHON_NOTE_FIELD = "note";
const UNREADABLE_TEXT_RESULT: TextResultView = { kind: "unreadable" };

export function gekiScriptSections(script: GekiScriptLike): readonly TextResultSection[] {
  return GEKI_OUTPUT_FIELDS.map((field) => ({ field, label: GEKI_SECTION_LABELS[field], value: gekiSectionText(script, field) }));
}

function gekiDraftView(content: string): TextResultView {
  const draft = decodeTextDraft("geki", content);
  return draft === null ? UNREADABLE_TEXT_RESULT : { kind: "sections", sections: gekiScriptSections(draft) };
}

export function ehonBookHeading(index: number): string {
  return `${index + 1}冊目`;
}

function ehonBookSection(field: EhonBookSection, book: EhonBook, index: number): TextResultSection {
  return {
    field,
    label: ehonBookHeading(index),
    title: book.title,
    value: EHON_BOOK_TEXT_FIELDS.filter((name) => book[name].trim() !== "").map((name) => `${EHON_BOOK_LABELS[name]}：${book[name]}`).join("\n"),
    link: { label: "確かめたページ", url: book.source_url },
  };
}

export function ehonDraftSections(draft: EhonDraft): readonly TextResultSection[] {
  const note = draft.note.trim() === "" ? [] : [{ field: EHON_NOTE_FIELD, label: EHON_NOTE_LABEL, value: draft.note }];
  const books = EHON_BOOK_SECTIONS.flatMap((field, index) => {
    const book = draft.books[index];
    return book === undefined ? [] : [ehonBookSection(field, book, index)];
  });
  return [...books, ...note];
}

function ehonDraftView(content: string): TextResultView {
  const draft = decodeTextDraft("ehon", content);
  return draft === null ? UNREADABLE_TEXT_RESULT : { kind: "sections", sections: ehonDraftSections(draft) };
}

interface StructuredTextResult {
  readonly view: (content: string) => TextResultView;
  readonly staffOnly: readonly string[];
}

const STRUCTURED_TEXT_RESULTS: Readonly<Record<Exclude<TextFeatureId, TextFieldFeatureId>, StructuredTextResult>> = {
  geki: { view: gekiDraftView, staffOnly: [] },
  ehon: { view: ehonDraftView, staffOnly: [EHON_NOTE_FIELD] },
};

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
  return isTextFieldFeatureId(featureId) ? textFieldsDraftView(featureId, content) : STRUCTURED_TEXT_RESULTS[featureId].view(content);
}

export function textResultView(featureId: string, content: string): TextResultView {
  const view = textDraftView(featureId, content);
  if (view.kind !== "sections" || !isTextFieldFeatureId(featureId)) return view;
  const mayBeBlank: readonly string[] = TEXT_BLANK_FIELDS[featureId];
  const fixed = TEXT_FIXED_SECTIONS[featureId];
  const written = view.sections.filter(({ field, value }) => value.trim() !== "" || !mayBeBlank.includes(field));
  return { kind: "sections", sections: fixed === null ? written : [...written, fixed] };
}

export function textSectionsToHandOver(featureId: string, sections: readonly TextResultSection[]): readonly TextResultSection[] {
  if (!isTextFeatureId(featureId)) return sections;
  const staffOnly: readonly string[] = isTextFieldFeatureId(featureId) ? TEXT_STAFF_ONLY_FIELDS[featureId] : STRUCTURED_TEXT_RESULTS[featureId].staffOnly;
  return sections.filter(({ field }) => !staffOnly.includes(field));
}

export function textSectionText({ value, link }: TextResultSection): string {
  return link === undefined ? value : [value, `${link.label}：${link.url}`].filter((line) => line !== "").join("\n");
}

export function textSectionsWithHeadings(sections: readonly TextResultSection[]): string {
  return sections.filter((section) => textSectionText(section).trim() !== "").map((section) => `■${section.label}\n${textSectionText(section)}`).join("\n\n");
}

export function textHandOverText(featureId: string, sections: readonly TextResultSection[]): string {
  const withHeadings = isTextFeatureId(featureId) && TEXT_COPY_HEADINGS[featureId] === "included";
  const handedOver = textSectionsToHandOver(featureId, sections);
  return withHeadings ? textSectionsWithHeadings(handedOver) : handedOver.map(textSectionText).join("\n\n");
}

export function textResultCopyText(featureId: string, content: string): string | null {
  const view = textResultView(featureId, content);
  return view.kind === "sections" ? textHandOverText(featureId, view.sections) : null;
}
