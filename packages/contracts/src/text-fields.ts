import { hasExactKeys, isRecord } from "./record.js";
import { parseTextDraftJson } from "./text-json.js";

export function boundedText(value: unknown, maxLength: number): string | null {
  return typeof value === "string" && [...value].length <= maxLength ? value.trim() : null;
}

export function promptDataBlock(label: string, value: string): readonly [string, string, string] {
  let marker = label;
  while (value.includes(`END ${marker}`)) marker += "x";
  return [`BEGIN ${marker}`, value, `END ${marker}`];
}

export type TextFieldsOutputParse<Field extends string> =
  | { readonly kind: "draft"; readonly draft: Readonly<Record<Field, string>> }
  | { readonly kind: "empty" }
  | { readonly kind: "schema_invalid" };

function hasEveryField<Field extends string>(fields: readonly Field[], texts: Partial<Record<Field, string>>): texts is Record<Field, string> {
  return fields.every((field) => texts[field] !== undefined);
}

export function parseTextFieldsOutput<Field extends string>(value: string, fields: readonly Field[], maxLength: number): TextFieldsOutputParse<Field> {
  const parsed = parseTextDraftJson(value);
  if (!isRecord(parsed) || !hasExactKeys(parsed, fields)) return { kind: "schema_invalid" };
  const draft: Partial<Record<Field, string>> = {};
  let blanks = 0;
  for (const field of fields) {
    const text = boundedText(parsed[field], maxLength);
    if (text === null) return { kind: "schema_invalid" };
    if (text.length === 0) blanks += 1;
    draft[field] = text;
  }
  if (blanks === fields.length) return { kind: "empty" };
  return blanks === 0 && hasEveryField(fields, draft) ? { kind: "draft", draft } : { kind: "schema_invalid" };
}
