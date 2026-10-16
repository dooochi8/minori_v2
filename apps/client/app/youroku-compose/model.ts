export type YourokuClipboardWriter = (value: string) => Promise<void>;

export function yourokuNavigationDiscardsInput(
  current: Readonly<{ pathname: string; search: string }>,
  next: Readonly<{ pathname: string; search: string }>,
): boolean {
  return current.pathname !== next.pathname;
}

export type YourokuCopyOutcome =
  | Readonly<{ kind: "success" }>
  | Readonly<{ kind: "empty" }>
  | Readonly<{ kind: "unsupported" }>
  | Readonly<{ kind: "failed" }>;

export interface YourokuCopyRequest {
  readonly attempt: number;
  readonly promise: Promise<YourokuCopyOutcome>;
}

export async function copyYourokuText(
  value: string,
  writer: YourokuClipboardWriter | undefined,
): Promise<YourokuCopyOutcome> {
  if (value.trim().length === 0) return { kind: "empty" };
  if (writer === undefined) return { kind: "unsupported" };
  try {
    await writer(value);
    return { kind: "success" };
  } catch {
    return { kind: "failed" };
  }
}

export function createYourokuCopyController() {
  let currentAttempt = 0;
  return {
    copy(value: string, writer: YourokuClipboardWriter | undefined): YourokuCopyRequest {
      const attempt = currentAttempt + 1;
      currentAttempt = attempt;
      return { attempt, promise: copyYourokuText(value, writer) };
    },
    invalidate() {
      currentAttempt += 1;
    },
    isCurrent(attempt: number) {
      return attempt === currentAttempt;
    },
  };
}
