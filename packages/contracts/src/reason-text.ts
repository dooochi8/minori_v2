import { hasExactKeys, isRecord } from "./record.js";

export const INVISIBLE_OR_CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

export type ReasonBodyValidation =
  | Readonly<{ ok: true; value: Readonly<{ reason: string }> }>
  | Readonly<{ ok: false }>;

export function codePointLength(value: string): number {
  return [...value].length;
}

export function validateReasonBody(value: unknown, maxLength: number): ReasonBodyValidation {
  if (!isRecord(value) || !hasExactKeys(value, ["reason"]) || typeof value.reason !== "string") return { ok: false };
  const reason = value.reason.normalize("NFC").trim();
  const withoutLineBreaks = reason.replace(/\r?\n/gu, "");
  const length = codePointLength(reason);
  if (length === 0 || length > maxLength || INVISIBLE_OR_CONTROL.test(withoutLineBreaks)) return { ok: false };
  return { ok: true, value: { reason } };
}
