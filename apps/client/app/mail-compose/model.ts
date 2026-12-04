import { aiRunDetailPath } from "../ai-results/paths.js";
import type { GardenState } from "../garden-model.js";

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
  | Readonly<{ navigation: "home" }>
  | Readonly<{ navigation: "runs"; to: string }>;

export function mailComposeReturn(state: GardenState, params: URLSearchParams): MailComposeReturn {
  const runId = params.get("sourceRunId") ?? "";
  const organizationId = params.get("organizationId") ?? "";
  const sourceInScope = runId.length > 0 && state.kind === "ready" && state.gardens.some((garden) => garden.id === organizationId);
  return sourceInScope ? { navigation: "runs", to: aiRunDetailPath(runId, organizationId) } : { navigation: "home" };
}
