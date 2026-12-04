import { aiRunDetailPath } from "../ai-results/model.js";

export type MailClipboardWriter = (value: string) => Promise<void>;

/** Hash-only and unrelated query changes keep the same editor instance. */
export function mailNavigationDiscardsInput(
  current: Readonly<{ pathname: string; search: string }>,
  next: Readonly<{ pathname: string; search: string }>,
  selectedGardenId = "",
): boolean {
  if (current.pathname !== next.pathname) return true;
  const currentSearch = new URLSearchParams(current.search);
  const nextSearch = new URLSearchParams(next.search);
  return ["sourceRunId", "organizationId"].some((name) => (
    (currentSearch.get(name) ?? (name === "organizationId" ? selectedGardenId : "")) !==
    (nextSearch.get(name) ?? (name === "organizationId" ? selectedGardenId : ""))
  ));
}

export function mailNavigationClearsResult(
  current: Readonly<{ pathname: string; search: string }>,
  next: Readonly<{ pathname: string; search: string }>,
): boolean {
  if (current.pathname !== next.pathname) return false;
  const expected = new URLSearchParams(current.search);
  if (!["runId", "sourceRunId", "organizationId"].some((key) => expected.has(key))) return false;
  for (const key of ["runId", "sourceRunId", "organizationId"]) expected.delete(key);
  return expected.toString() === new URLSearchParams(next.search).toString();
}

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

export type MailComposeReturn =
  | Readonly<{ kind: "home"; navigation: "home"; to: "/" }>
  | Readonly<{ kind: "source-run"; navigation: "runs"; to: string }>;

export function mailComposeReturn(source: Readonly<{ runId: string; organizationId: string; scopeInvalid: boolean }>): MailComposeReturn {
  if (source.runId.length === 0 || source.organizationId.length === 0 || source.scopeInvalid) return { kind: "home", navigation: "home", to: "/" };
  return { kind: "source-run", navigation: "runs", to: aiRunDetailPath(source.runId, source.organizationId) };
}
