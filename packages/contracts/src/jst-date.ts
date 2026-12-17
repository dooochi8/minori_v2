const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function jstDateAfterDays(nowEpochMs: number, days: number): string {
  return new Date(nowEpochMs + JST_OFFSET_MS + days * DAY_MS).toISOString().slice(0, 10);
}

export function jstDayEndEpochMs(date: string): number | null {
  const match = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/u.exec(date);
  if (match === null) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const start = Date.UTC(year, month - 1, day);
  const parsed = new Date(start);
  if (parsed.getUTCFullYear() !== year || parsed.getUTCMonth() !== month - 1 || parsed.getUTCDate() !== day) return null;
  return start + DAY_MS - JST_OFFSET_MS;
}
