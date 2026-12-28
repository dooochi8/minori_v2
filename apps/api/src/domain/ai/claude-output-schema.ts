import { isRecord } from "@minori/contracts";

import type { JsonSchema } from "./provider.js";

const COPIED_KEYWORDS = ["type", "enum", "required", "additionalProperties"];
const CONVERTED_KEYWORDS = ["properties", "items", "minItems"];
const CHECKED_BY_FEATURE_KEYWORDS = ["$schema", "$id", "minLength", "maxLength", "minimum", "maximum", "maxItems"];
const KNOWN_KEYWORDS = new Set([...COPIED_KEYWORDS, ...CONVERTED_KEYWORDS, ...CHECKED_BY_FEATURE_KEYWORDS]);

class UnsupportedOutputSchema extends Error {}

function convert(schema: unknown): JsonSchema {
  if (!isRecord(schema) || Object.keys(schema).some((keyword) => !KNOWN_KEYWORDS.has(keyword))) throw new UnsupportedOutputSchema();
  const converted: Record<string, unknown> = {};
  for (const keyword of COPIED_KEYWORDS) {
    if (schema[keyword] !== undefined) converted[keyword] = schema[keyword];
  }
  if (isRecord(schema.properties)) {
    converted.properties = Object.fromEntries(Object.entries(schema.properties).map(([name, property]) => [name, convert(property)]));
  }
  if (schema.items !== undefined) converted.items = convert(schema.items);
  if (schema.minItems !== undefined) converted.minItems = schema.minItems === 0 ? 0 : 1;
  return converted;
}

export function claudeOutputSchema(schema: JsonSchema): JsonSchema | null {
  try {
    return convert(schema);
  } catch (error) {
    if (error instanceof UnsupportedOutputSchema) return null;
    throw error;
  }
}
