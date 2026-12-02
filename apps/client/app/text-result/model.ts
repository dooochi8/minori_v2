import { decodeTextDraftFields, isTextFeatureId, type TEXT_FIELDS, type TextFeatureId } from "@minori/contracts";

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

export function textResultView(featureId: string, content: string | null): TextResultView {
  if (content === null || !isTextFeatureId(featureId)) return { kind: "unreadable" };
  const fields = decodeTextDraftFields(featureId, content);
  if (fields === null) return { kind: "unreadable" };
  const labels: Readonly<Record<string, string>> = TEXT_FIELD_LABELS[featureId];
  const sections: TextResultSection[] = [];
  for (const [field, value] of Object.entries(fields)) {
    const label = labels[field];
    if (label === undefined) return { kind: "unreadable" };
    sections.push({ field, label, value });
  }
  return { kind: "sections", sections };
}
