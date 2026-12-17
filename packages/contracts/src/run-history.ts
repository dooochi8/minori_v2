export const AI_RUN_HISTORY_TITLE_MAX_LENGTH = 80;

export const AI_RUN_HISTORY_TITLE_UNAVAILABLE_MESSAGE = "保持期間が過ぎた結果や、結果のない実行にはタイトルを付けられません。";

const INVISIBLE_CHARACTER = /\p{Cc}|(?!\u200D)\p{Cf}/u;

export function isAiRunHistoryTitle(value: string): boolean {
  const length = [...value].length;
  return (
    length > 0 &&
    length <= AI_RUN_HISTORY_TITLE_MAX_LENGTH &&
    value === value.trim() &&
    !INVISIBLE_CHARACTER.test(value)
  );
}

export function normalizeAiRunHistoryTitle(value: string): string | null {
  const title = value.trim();
  return isAiRunHistoryTitle(title) ? title : null;
}

const ENTRY_CHANGE_KEYS = new Set(["title", "pinned", "archived"]);

export interface AiRunHistoryEntryChange {
  readonly title?: string | null;
  readonly pinned?: boolean;
  readonly archived?: boolean;
}

function parseTitleChange(value: unknown): string | null | undefined {
  if (value === null) return null;
  return typeof value === "string" ? normalizeAiRunHistoryTitle(value) ?? undefined : undefined;
}

function parseFlagChange(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

export function parseAiRunHistoryEntryChange(value: unknown): AiRunHistoryEntryChange | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (entries.length === 0 || entries.some(([key]) => !ENTRY_CHANGE_KEYS.has(key))) return null;
  let change: AiRunHistoryEntryChange = {};
  for (const [key, raw] of entries) {
    if (key === "title") {
      const title = parseTitleChange(raw);
      if (title === undefined) return null;
      change = { ...change, title };
    } else {
      const flag = parseFlagChange(raw);
      if (flag === undefined) return null;
      change = key === "pinned" ? { ...change, pinned: flag } : { ...change, archived: flag };
    }
  }
  return change;
}

export function aiRunHistoryTitleRule(): string {
  return `タイトルは1〜${AI_RUN_HISTORY_TITLE_MAX_LENGTH}文字で入力してください。`;
}

const RUN_ID_MAX_LENGTH = 128;
const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]*$/u;

export function isRunIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.length <= RUN_ID_MAX_LENGTH && RUN_ID_PATTERN.test(value);
}
