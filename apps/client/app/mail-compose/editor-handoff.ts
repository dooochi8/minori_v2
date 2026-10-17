import type { MailReplyDraft } from "@minori/contracts";
import type { TextEditorSeed, TextEditorState, TextEditorTarget } from "../shared-form/persistent-editor";

export interface MailGenerationAttempt {
  readonly fromRunId: string | null;
  readonly value: Readonly<MailReplyDraft> | null;
  acceptedRunId: string | null;
}

export function mailAcceptedRunNavigation(
  current: { readonly pathname: string; readonly search: string },
  next: { readonly pathname: string; readonly search: string },
  action: string,
  fromRunId: string | null,
  organizationId: string,
): string | null {
  if (action !== "PUSH" || current.pathname !== next.pathname) return null;
  const before = new URLSearchParams(current.search);
  const after = new URLSearchParams(next.search);
  const runId = after.get("runId");
  if ((fromRunId !== null || before.has("organizationId")) && before.get("organizationId") !== organizationId) return null;
  if (before.get("runId") !== fromRunId || !runId || runId === fromRunId || after.get("organizationId") !== organizationId) return null;
  for (const params of [before, after]) { params.delete("runId"); params.delete("organizationId"); }
  return before.toString() === after.toString() ? runId : null;
}

export function mailEditorSeed(
  attempt: MailGenerationAttempt | null,
  runId: string,
  target: TextEditorTarget<"mail">,
): TextEditorSeed<"mail"> | undefined {
  return attempt?.acceptedRunId === runId && attempt.value !== null
    ? { target, value: attempt.value } : undefined;
}

export function mailEditorNeedsSave(
  previous: TextEditorState<"mail"> | null,
  next: TextEditorState<"mail">,
  needed: boolean,
): boolean {
  if (next.kind !== "ready") return false;
  if (previous?.kind !== "ready" || previous.target !== next.target) return next.dirty;
  if (next.revision > previous.revision && !next.dirty) return false;
  return needed || next.dirty || next.value.subject !== previous.value.subject || next.value.body !== previous.value.body;
}
