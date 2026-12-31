import { isDistinctList } from "./record.js";

const API_IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;

export function isApiIdentifier(value: unknown): value is string {
  return typeof value === "string" && API_IDENTIFIER.test(value);
}

export function isUtcTimestamp(value: unknown): value is string {
  return typeof value === "string" && UTC_TIMESTAMP.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString() === value;
}

export function readKnownIds<T extends string>(value: unknown, isKnown: (entry: unknown) => entry is T): readonly T[] | null {
  return isDistinctList(value, (entry) => typeof entry === "string") ? value.filter(isKnown) : null;
}
