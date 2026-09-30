export type MailClipboardWriter = (value: string) => Promise<void>;

export type MailCopyOutcome =
  | Readonly<{ kind: "success" }>
  | Readonly<{ kind: "empty" }>
  | Readonly<{ kind: "unsupported" }>
  | Readonly<{ kind: "failed" }>;

export interface MailCopyRequest {
  readonly attempt: number;
  readonly promise: Promise<MailCopyOutcome>;
}

/**
 * Clipboard access is kept behind a small boundary so the UI can distinguish
 * an empty value, an unavailable API, a rejected permission, and success.
 */
export async function copyMailText(
  value: string,
  writer: MailClipboardWriter | undefined,
): Promise<MailCopyOutcome> {
  if (value.trim().length === 0) return { kind: "empty" };
  if (writer === undefined) return { kind: "unsupported" };
  try {
    await writer(value);
    return { kind: "success" };
  } catch {
    return { kind: "failed" };
  }
}

export function createMailCopyController() {
  let currentAttempt = 0;
  return {
    copy(value: string, writer: MailClipboardWriter | undefined): MailCopyRequest {
      const attempt = currentAttempt + 1;
      currentAttempt = attempt;
      return { attempt, promise: copyMailText(value, writer) };
    },
    invalidate() {
      currentAttempt += 1;
    },
    isCurrent(attempt: number) {
      return attempt === currentAttempt;
    },
  };
}
