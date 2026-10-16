export type SeisakuClipboardWriter = (value: string) => Promise<void>;

export function seisakuNavigationDiscardsInput(
  current: Readonly<{ pathname: string; search: string }>,
  next: Readonly<{ pathname: string; search: string }>,
): boolean {
  return current.pathname !== next.pathname;
}

export type SeisakuCopyOutcome =
  | Readonly<{ kind: "success" }>
  | Readonly<{ kind: "empty" }>
  | Readonly<{ kind: "unsupported" }>
  | Readonly<{ kind: "failed" }>;

export interface SeisakuCopyRequest {
  readonly attempt: number;
  readonly promise: Promise<SeisakuCopyOutcome>;
}

export async function copySeisakuText(
  value: string,
  writer: SeisakuClipboardWriter | undefined,
): Promise<SeisakuCopyOutcome> {
  if (value.trim().length === 0) return { kind: "empty" };
  if (writer === undefined) return { kind: "unsupported" };
  try {
    await writer(value);
    return { kind: "success" };
  } catch {
    return { kind: "failed" };
  }
}

export function createSeisakuCopyController() {
  let currentAttempt = 0;
  return {
    copy(value: string, writer: SeisakuClipboardWriter | undefined): SeisakuCopyRequest {
      const attempt = currentAttempt + 1;
      currentAttempt = attempt;
      return { attempt, promise: copySeisakuText(value, writer) };
    },
    invalidate() {
      currentAttempt += 1;
    },
    isCurrent(attempt: number) {
      return attempt === currentAttempt;
    },
  };
}
