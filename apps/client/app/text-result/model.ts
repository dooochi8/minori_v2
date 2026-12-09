import { decodeTextDraft, isTextFeatureId, TEXT_FIELD_LABELS, TEXT_FIELDS } from "@minori/contracts";

export { TEXT_FIELD_LABELS } from "@minori/contracts";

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

export function textResultView(featureId: string, content: string): TextResultView {
  if (!isTextFeatureId(featureId)) return UNREADABLE;
  switch (featureId) {
    case "mail": return sections(TEXT_FIELDS.mail, TEXT_FIELD_LABELS.mail, decodeTextDraft("mail", content));
    case "seisaku": return sections(TEXT_FIELDS.seisaku, TEXT_FIELD_LABELS.seisaku, decodeTextDraft("seisaku", content));
    case "youroku": return sections(TEXT_FIELDS.youroku, TEXT_FIELD_LABELS.youroku, decodeTextDraft("youroku", content));
  }
}
