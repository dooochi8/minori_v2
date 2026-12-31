export function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function hasExactKeys(value: Readonly<Record<string, unknown>>, keys: readonly string[]): boolean {
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

export function isRecordOf<K extends string, T>(value: unknown, keys: readonly K[], isEntry: (entry: unknown) => entry is T): value is Readonly<Record<K, T>> {
  return isRecord(value) && hasExactKeys(value, keys) && keys.every((key) => isEntry(value[key]));
}

export function isDistinctList<T>(value: unknown, isEntry: (entry: unknown) => entry is T): value is readonly T[] {
  return Array.isArray(value) && value.every(isEntry) && new Set(value).size === value.length;
}

export function isBoundedText(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= maxLength;
}

export function isBoundedList<T>(value: unknown, maxItems: number, isItem: (item: unknown) => item is T): value is readonly T[] {
  return Array.isArray(value) && value.length <= maxItems && value.every(isItem);
}

export function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return values.some((candidate) => candidate === value);
}
