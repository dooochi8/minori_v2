import type { YourokuDraft } from "@minori/contracts";

import type { TextEditorSeed, TextEditorState, TextEditorTarget } from "../shared-form/persistent-editor";
import type { TextClient } from "../text-generation/client";
import type { TextRunReceipt, TextRunState } from "../text-generation/hooks";
import { yourokuInheritedDraft, type YourokuSource } from "./model.js";

export interface YourokuInheritance {
  readonly id: symbol;
  readonly previous: YourokuInheritance | null;
  readonly keepEditing: boolean;
  readonly fromRunId: string | null;
  readonly source: YourokuSource | null;
  readonly fromTarget: TextEditorTarget<"youroku"> | null;
  readonly value: Readonly<YourokuDraft> | null;
  readonly manualEdits: Partial<YourokuDraft>;
  readonly receipt: TextRunReceipt<"youroku"> | null;
}

export interface YourokuRunSelection {
  readonly client: TextClient<"youroku">;
  readonly runId: string | null;
  readonly runState: TextRunState<"youroku">;
}

function editorValue(editor: TextEditorState<"youroku"> | null, target: TextEditorTarget<"youroku"> | null): Readonly<YourokuDraft> | null {
  return editor?.kind === "ready" && editor.target === target ? editor.value : null;
}

export function keepYourokuInheritanceOnNavigation(carry: YourokuInheritance | null, selection: YourokuRunSelection): YourokuInheritance | null {
  if (carry === null) return null;
  const accepted = carry.receipt?.target;
  const planned = accepted?.client === selection.client && accepted.runId === selection.runId
    && "target" in selection.runState && accepted === selection.runState.target;
  return selection.runId !== carry.fromRunId && !planned ? null : carry;
}

export function yourokuInheritanceReachedRun(carry: YourokuInheritance | null, runState: TextRunState<"youroku">): boolean {
  return carry !== null && carry.receipt !== null && "target" in runState && carry.receipt.target === runState.target;
}

export function yourokuInheritsManual(carry: YourokuInheritance | null, runState: TextRunState<"youroku">): boolean {
  return carry !== null && carry.keepEditing && carry.fromTarget === null && yourokuInheritanceReachedRun(carry, runState);
}

export function yourokuInheritanceSeed(
  carry: YourokuInheritance | null,
  runState: TextRunState<"youroku">,
  target: TextEditorTarget<"youroku"> | null,
  source: YourokuSource | null,
  manualEdits: Partial<YourokuDraft>,
): TextEditorSeed<"youroku"> | undefined {
  if (!target || !source || !carry?.keepEditing || runState.kind !== "ready" || carry.receipt?.target !== runState.target || runState.run.result?.reference !== target.artifactId) return undefined;
  const edits = yourokuInheritsManual(carry, runState) ? manualEdits : carry.manualEdits;
  return { target, value: carry.value ?? yourokuInheritedDraft(source.draft, edits) };
}

export function beginYourokuInheritance(
  current: YourokuInheritance | null,
  start: { readonly keepEditing: boolean; readonly runId: string | null; readonly source: YourokuSource | null; readonly target: TextEditorTarget<"youroku"> | null; readonly editor: TextEditorState<"youroku"> | null },
): YourokuInheritance | null {
  if (current?.receipt === null) return null;
  return {
    id: Symbol("youroku-inheritance"), previous: current, keepEditing: start.keepEditing, fromRunId: start.runId, source: start.source, fromTarget: start.target,
    receipt: null, manualEdits: {}, value: start.keepEditing ? editorValue(start.editor, start.target) : null,
  };
}

export function acceptYourokuInheritance(
  current: YourokuInheritance | null,
  attempt: YourokuInheritance,
  receipt: TextRunReceipt<"youroku">,
  live: { readonly client: TextClient<"youroku">; readonly runId: string | null; readonly target: TextEditorTarget<"youroku"> | null; readonly editor: TextEditorState<"youroku"> | null; readonly manualEdits: Partial<YourokuDraft> },
  client: TextClient<"youroku">,
): YourokuInheritance | null {
  if (current?.id !== attempt.id || live.client !== client || live.runId !== attempt.fromRunId || receipt.target.client !== client
    || receipt.parentRunId !== attempt.fromRunId || live.target !== attempt.fromTarget) return current;
  const accepted = editorValue(live.editor, current.fromTarget);
  return {
    ...current, previous: null, receipt, manualEdits: current.keepEditing ? live.manualEdits : {},
    value: current.keepEditing && accepted !== null ? accepted : current.value,
  };
}

export function rememberYourokuEditorValue(current: YourokuInheritance | null, editor: TextEditorState<"youroku">): YourokuInheritance | null {
  if (current === null || editor.kind !== "ready" || !current.keepEditing || current.fromTarget !== editor.target || current.value === editor.value) return current;
  return { ...current, value: editor.value };
}

export function cancelYourokuInheritance(current: YourokuInheritance | null, attempt: YourokuInheritance): YourokuInheritance | null {
  return current?.id === attempt.id && current.receipt === null ? attempt.previous : current;
}

export function yourokuRunChangeAllowed(current: YourokuInheritance | null, currentSearch: string, nextSearch: string, action: string): boolean {
  return action === "PUSH" && current !== null && current.receipt !== null
    && new URLSearchParams(currentSearch).get("runId") === current.fromRunId
    && new URLSearchParams(nextSearch).get("runId") === current.receipt.target.runId;
}
