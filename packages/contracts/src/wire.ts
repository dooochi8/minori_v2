import { isDistinctList, isRecord } from "./record.js";

const API_IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const UTC_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;

export function isApiIdentifier(value: unknown): value is string {
  return typeof value === "string" && API_IDENTIFIER.test(value);
}

export function isUtcTimestamp(value: unknown): value is string {
  return typeof value === "string" && UTC_TIMESTAMP.test(value) && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString() === value;
}

export function readKnownIds<T extends string>(value: unknown, isKnown: (entry: unknown) => entry is T): readonly T[] | null {
  return isDistinctList(value, isApiIdentifier) ? value.filter(isKnown) : null;
}

export type KnownValues = Readonly<Record<string, (value: unknown) => boolean>>;

export function isUnknownId(value: unknown, isKnown: (value: unknown) => boolean): boolean {
  return isApiIdentifier(value) && !isKnown(value);
}

export function holdsUnknownId(row: unknown, known: KnownValues): boolean {
  return isRecord(row) && Object.entries(known).some(([field, isKnown]) => isUnknownId(row[field], isKnown));
}

export interface RowsWithKnownIds {
  readonly rows: readonly unknown[];
  readonly skipped: number;
}

export interface PageOfKnownRows {
  readonly rows: readonly unknown[];
  readonly skippedIds: readonly string[];
}

export function skipPageRowsWithUnknownIds(
  sent: readonly unknown[],
  hasUnknownId: (row: unknown) => boolean,
  ownIdOf: (row: Readonly<Record<string, unknown>>) => string | null,
): PageOfKnownRows | null {
  const rows: unknown[] = [];
  const skippedIds: string[] = [];
  for (const row of sent) {
    if (!isRecord(row) || !hasUnknownId(row)) {
      rows.push(row);
      continue;
    }
    const id = ownIdOf(row);
    if (id === null) return null;
    skippedIds.push(id);
  }
  return { rows, skippedIds };
}

export function skipRowsWithUnknownIds(sent: readonly unknown[], hasUnknownId: (row: unknown) => boolean): RowsWithKnownIds {
  const rows = sent.filter((row) => !hasUnknownId(row));
  return { rows, skipped: sent.length - rows.length };
}
