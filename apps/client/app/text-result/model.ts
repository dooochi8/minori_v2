import { decodeTextDraft, GEKI_OUTPUT_FIELDS, isTextFeatureId, parseGekiOutput, TEXT_FIELDS, type TextFeatureId } from "@minori/contracts";
import { gekiScriptFromDraft, gekiSectionText, GEKI_SECTION_LABELS } from "../geki-compose/script.js";

type FieldLabels<F extends TextFeatureId> = { readonly [Field in (typeof TEXT_FIELDS)[F][number]]: string };

export const TEXT_FIELD_LABELS: { readonly [F in TextFeatureId]: FieldLabels<F> } = {
  mail: { subject: "件名", body: "本文" },
  seisaku: {
    title: "タイトル",
    materials: "材料",
    preparation: "準備",
    steps: "手順",
    duration: "時間",
    aim: "ねらい",
    safety_notes: "安全注意",
    how_to_play: "遊び方",
    arrangement: "アレンジ",
  },
  youroku: { draft: "文案", cautions: "注意点", revision_candidates: "修正候補" },
};

export interface TextResultSection {
  readonly field: string;
  readonly label: string;
  readonly value: string;
}

export type TextResultView =
  | { readonly kind: "sections"; readonly sections: readonly TextResultSection[] }
  | { readonly kind: "unreadable" };

const UNREADABLE: TextResultView = { kind: "unreadable" };

function sections<Field extends string>(
  fields: readonly Field[],
  labels: { readonly [Key in Field]: string },
  draft: { readonly [Key in Field]: string } | null,
): TextResultView {
  if (draft === null) return UNREADABLE;
  return { kind: "sections", sections: fields.map((field) => ({ field, label: labels[field], value: draft[field] })) };
}

function gekiSections(content: string): TextResultView {
  const output = parseGekiOutput(content);
  if (output.kind !== "draft") return UNREADABLE;
  const { script } = gekiScriptFromDraft(output.draft);
  return { kind: "sections", sections: GEKI_OUTPUT_FIELDS.map((field) => ({ field, label: GEKI_SECTION_LABELS[field], value: gekiSectionText(script, field) })) };
}

export function textResultView(featureId: string, content: string): TextResultView {
  if (featureId === "geki") return gekiSections(content);
  if (!isTextFeatureId(featureId)) return UNREADABLE;
  switch (featureId) {
    case "mail": return sections(TEXT_FIELDS.mail, TEXT_FIELD_LABELS.mail, decodeTextDraft("mail", content));
    case "seisaku": return sections(TEXT_FIELDS.seisaku, TEXT_FIELD_LABELS.seisaku, decodeTextDraft("seisaku", content));
    case "youroku": return sections(TEXT_FIELDS.youroku, TEXT_FIELD_LABELS.youroku, decodeTextDraft("youroku", content));
  }
}
