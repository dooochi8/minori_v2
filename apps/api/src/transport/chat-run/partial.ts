export type PartialText =
  | { readonly kind: "ok"; readonly text: string; readonly nextCursor: number }
  | { readonly kind: "unusable_cursor" };

const CURSOR_PATTERN = /^(?:0|[1-9]\d{0,8})$/u;

export function parseCursor(value: string | null): number | null {
  return value !== null && CURSOR_PATTERN.test(value) ? Number(value) : null;
}

function isHighSurrogate(codeUnit: number): boolean {
  return codeUnit >= 0xd800 && codeUnit <= 0xdbff;
}

function splitsCharacter(text: string, index: number): boolean {
  return index > 0 && isHighSurrogate(text.charCodeAt(index - 1));
}

export function readPartial(text: string, cursor: number): PartialText {
  if (cursor > text.length || splitsCharacter(text, cursor)) return { kind: "unusable_cursor" };
  const nextCursor = splitsCharacter(text, text.length) ? text.length - 1 : text.length;
  return { kind: "ok", text: text.slice(cursor, nextCursor), nextCursor };
}
