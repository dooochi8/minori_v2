import type { MailReplyDraft } from "@minori/contracts";
import type { TextClient } from "../text-generation/client";
import type { TextRunReceipt, TextRunState } from "../text-generation/hooks";
import { textEditorUnsavedExceptEditBeforeReload, textEditorUnsaved, type TextEditorSeed, type TextEditorState, type TextEditorTarget } from "../shared-form/persistent-editor-model.js";

export interface MailGenerationAttempt {
  readonly id: symbol;
  readonly owner: TextClient<"mail">;
  readonly source: TextEditorTarget<"mail"> | null;
  readonly parentRunId: string | null;
  readonly sourceSearch: string;
  readonly preserve: boolean;
  readonly enteredResult: boolean;
  readonly receipt: TextRunReceipt<"mail"> | null;
  readonly value: Readonly<MailReplyDraft> | null;
}

const SETTLED_OBSERVATIONS: readonly string[] = ["error", "empty", "refused", "failed", "cancelled"];

export function reconcileMailAttempt(
  attempt: MailGenerationAttempt | null,
  client: TextClient<"mail">,
  runId: string | null,
  state: TextRunState<"mail">,
  observationKind: string,
): MailGenerationAttempt | null {
  if (attempt === null || !mailAttemptOwnsSelection(attempt, client, runId) || SETTLED_OBSERVATIONS.includes(observationKind)) return null;
  if (!attempt.enteredResult && attempt.receipt !== null && "target" in state && state.target === attempt.receipt.target) return { ...attempt, enteredResult: true };
  return attempt;
}

export function mailEditorSeed(
  attempt: MailGenerationAttempt | null,
  state: TextRunState<"mail">,
  target: TextEditorTarget<"mail">,
): TextEditorSeed<"mail"> | undefined {
  return state.kind === "ready" && state.run.status === "succeeded" &&
    state.run.outcome?.kind === "completed" && state.run.result != null && state.run.result.kind !== "image" &&
    attempt?.receipt?.target === state.target && state.target.client === target.client &&
    state.run.result.reference === target.artifactId && attempt.value !== null
    ? { target, value: attempt.value } : undefined;
}

export function mailEditorCanSwitch(state: TextEditorState<"mail"> | null, target: TextEditorTarget<"mail"> | null, needsSave: boolean): boolean {
  const unsaved = textEditorUnsaved(state, target);
  return state?.kind === "ready" && state.target === target && state.operation === null && !unsaved && !needsSave;
}

export function mailEditorNeedsSave(
  previous: TextEditorState<"mail"> | null,
  next: TextEditorState<"mail">,
  needed: boolean,
): boolean {
  const draftUnsaved = textEditorUnsavedExceptEditBeforeReload(next, next.target);
  if (next.kind !== "ready") return previous?.target === next.target && (needed || textEditorUnsavedExceptEditBeforeReload(previous, next.target));
  if (previous?.kind !== "ready" || previous.target !== next.target) return draftUnsaved;
  if (next.revision > previous.revision && !draftUnsaved) return false;
  return needed || draftUnsaved || next.value.subject !== previous.value.subject || next.value.body !== previous.value.body;
}

export function mailAttemptOwnsSelection(attempt: MailGenerationAttempt | null, client: TextClient<"mail">, runId: string | null): boolean {
  return attempt?.owner === client && (runId === attempt.receipt?.target.runId || (!attempt.enteredResult && runId === attempt.parentRunId));
}

function mailSelectionMatches(current: URLSearchParams, next: URLSearchParams): boolean {
  return ["runId", "organizationId", "sourceRunId"].every((key) => {
    const values = current.getAll(key);
    const nextValues = next.getAll(key);
    return values.length === nextValues.length && values.every((value, index) => value === nextValues[index]);
  });
}

export function mailNavigationChangesTarget(
  current: Readonly<{ pathname: string; search: string }>,
  next: Readonly<{ pathname: string; search: string }>,
): boolean {
  return current.pathname !== next.pathname || !mailSelectionMatches(new URLSearchParams(current.search), new URLSearchParams(next.search));
}

export function mailAcceptanceNavigation(attempt: MailGenerationAttempt | null, client: TextClient<"mail">,
  current: Readonly<{ pathname: string; search: string; hash: string }>, next: Readonly<{ pathname: string; search: string; hash: string }>): boolean {
  if (!attempt?.receipt || attempt.owner !== client || current.pathname !== next.pathname) return false;
  const expected = new URLSearchParams(current.search);
  if (!mailSelectionMatches(new URLSearchParams(attempt.sourceSearch), expected)) return false;
  expected.set("runId", attempt.receipt.target.runId);
  expected.set("organizationId", client.scope.organizationId);
  return new URLSearchParams(next.search).toString() === expected.toString() && next.hash === "";
}
