import type { MailReplyDraft } from "@minori/contracts";
import type { TextRunReceipt, TextRunState } from "../text-generation/hooks";
import type { TextEditorSeed, TextEditorState, TextEditorTarget } from "../shared-form/persistent-editor";

export interface MailGenerationAttempt {
  receipt: TextRunReceipt<"mail"> | null;
  value: Readonly<MailReplyDraft> | null;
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
  return state?.kind === "ready" && state.target === target && state.operation === null && !state.dirty && !needsSave;
}

export function mailEditorNeedsSave(
  previous: TextEditorState<"mail"> | null,
  next: TextEditorState<"mail">,
  needed: boolean,
): boolean {
  if (next.kind !== "ready") return previous?.target === next.target && (needed || (previous.kind === "ready" && previous.dirty));
  if (previous?.kind !== "ready" || previous.target !== next.target) return next.dirty;
  if (next.revision > previous.revision && !next.dirty) return false;
  return needed || next.dirty || next.value.subject !== previous.value.subject || next.value.body !== previous.value.body;
}
