import { hasExactKeys, isOneOf, isRecord } from "./record.js";
import { parseTextDraftJson } from "./text-json.js";

export function boundedText(value: unknown, maxLength: number): string | null {
  return typeof value === "string" && [...value].length <= maxLength ? value.trim() : null;
}

export function requiredText(value: unknown, maxLength: number): string | null {
  return boundedText(value, maxLength) || null;
}

export interface RejectedField<Field extends string> {
  readonly kind: "rejected";
  readonly field: Field;
}

export function rejected<Field extends string>(field: Field): RejectedField<Field> {
  return { kind: "rejected", field };
}

export type TextInputParse<Value, Field extends string> =
  | { readonly kind: "accepted"; readonly value: Value }
  | RejectedField<Field>;

export function isOptionalChoice<Choice extends string>(choices: readonly Choice[], value: unknown): value is Choice | "" | undefined {
  return value === undefined || value === "" || isOneOf(choices, value);
}

export type TextFieldsOutputParse<Field extends string> =
  | { readonly kind: "draft"; readonly draft: Readonly<Record<Field, string>> }
  | { readonly kind: "empty" }
  | { readonly kind: "schema_invalid" };

function hasEveryField<Field extends string>(fields: readonly Field[], texts: Partial<Record<Field, string>>): texts is Record<Field, string> {
  return fields.every((field) => texts[field] !== undefined);
}

export interface TextFieldsOutputRule<Field extends string> {
  readonly maxLength: number;
  readonly mayBeBlank?: readonly Field[];
}

export function parseTextFieldsOutput<Field extends string>(value: string, fields: readonly Field[], { maxLength, mayBeBlank = [] }: TextFieldsOutputRule<NoInfer<Field>>): TextFieldsOutputParse<Field> {
  const parsed = parseTextDraftJson(value);
  if (!isRecord(parsed) || !hasExactKeys(parsed, fields)) return { kind: "schema_invalid" };
  const draft: Partial<Record<Field, string>> = {};
  const blanks: Field[] = [];
  for (const field of fields) {
    const text = boundedText(parsed[field], maxLength);
    if (text === null) return { kind: "schema_invalid" };
    if (text.length === 0) blanks.push(field);
    draft[field] = text;
  }
  if (blanks.length === fields.length) return { kind: "empty" };
  return blanks.every((field) => mayBeBlank.includes(field)) && hasEveryField(fields, draft) ? { kind: "draft", draft } : { kind: "schema_invalid" };
}
