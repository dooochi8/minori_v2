import type { TextDraftByFeature, TextFieldFeatureId } from "@minori/contracts";

import type { TextEditorSeed, TextEditorTarget } from "../shared-form/persistent-editor-model.js";
import type { TextClient } from "./client.js";
import { applyTextDraftEdits, type TextDraftEdits } from "./compose-definition.js";
import type { TextRunReceipt, TextRunState, TextSubmissionResult } from "./hooks.js";
import { textRunNavigationDiscardsInput, type TextRunLocation } from "./navigation.js";
import { textSubmissionKeptInput } from "./submission.js";

export interface TextSubmissionOrigin<F extends TextFieldFeatureId> extends TextRunLocation {
  readonly client: TextClient<F>;
  readonly runId: string | null;
}

interface AcceptedHandoff<F extends TextFieldFeatureId> {
  readonly kind: "accepted";
  readonly attempt: symbol;
  readonly source: TextSubmissionOrigin<F>;
  readonly edits: TextDraftEdits<F> | null;
  readonly receipt: TextRunReceipt<F>;
  readonly arrived: boolean;
}

export type TextDraftHandoff<F extends TextFieldFeatureId> =
  | { readonly kind: "idle" }
  | AcceptedHandoff<F>
  | {
    readonly kind: "pending";
    readonly activity: "sending" | "unknown" | "confirming" | "blocked";
    readonly attempt: symbol;
    readonly source: TextSubmissionOrigin<F>;
    readonly edits: TextDraftEdits<F> | null;
    readonly previous: AcceptedHandoff<F> | null;
  };

export type TextDraftHandoffEvent<F extends TextFieldFeatureId> =
  | { readonly type: "begin"; readonly attempt: symbol; readonly source: TextSubmissionOrigin<F>; readonly edits: TextDraftEdits<F> | null }
  | { readonly type: "accepted"; readonly attempt: symbol; readonly receipt: TextRunReceipt<F> }
  | { readonly type: "confirm"; readonly attempt: symbol }
  | { readonly type: "finished"; readonly attempt: symbol; readonly result: TextSubmissionResult<F> }
  | { readonly type: "released" }
  | { readonly type: "reset" };

export function reduceTextDraftHandoff<F extends TextFieldFeatureId>(state: TextDraftHandoff<F>, event: TextDraftHandoffEvent<F>): TextDraftHandoff<F> {
  if (event.type === "reset") return { kind: "idle" };
  if (event.type === "released") return state.kind === "pending" ? state.previous ?? { kind: "idle" } : state;
  if (event.type === "begin") {
    if (state.kind === "pending") return state;
    return { kind: "pending", activity: "sending", attempt: event.attempt, source: event.source, edits: event.edits === null ? null : { ...event.edits, draft: { ...event.edits.draft } }, previous: state.kind === "accepted" ? state : null };
  }
  if (state.kind !== "pending" || state.attempt !== event.attempt) return state;
  if (event.type === "confirm") return state.activity === "unknown" ? { ...state, activity: "confirming" } : state;
  if (event.type === "finished") {
    if (event.result.kind === "acceptance_unknown" || (event.result.kind === "rejected" && event.result.reason === "busy" && state.activity === "confirming")) return { ...state, activity: "unknown" };
    if (textSubmissionKeptInput(event.result) && event.result.retry === "storage_blocked") return { ...state, activity: "blocked" };
    if (event.result.kind === "accepted") return state;
    return event.result.kind === "superseded" ? { kind: "idle" } : state.previous ?? { kind: "idle" };
  }
  if (event.receipt.target.client !== state.source.client || event.receipt.parentRunId !== state.source.runId) return state;
  return { kind: "accepted", attempt: state.attempt, source: state.source, edits: state.edits, receipt: event.receipt, arrived: false };
}

export interface TextRunSelection<F extends TextFieldFeatureId> {
  readonly client: TextClient<F>;
  readonly runId: string | null;
  readonly pathname: string;
}

export function atSubmissionOrigin<F extends TextFieldFeatureId>(source: TextSubmissionOrigin<F>, selection: TextRunSelection<F>): boolean {
  return source.client === selection.client && source.runId === selection.runId && source.pathname === selection.pathname;
}

export function reconcileTextDraftHandoff<F extends TextFieldFeatureId>(handoff: TextDraftHandoff<F>, selection: TextRunSelection<F>, state: TextRunState<F>): TextDraftHandoff<F> {
  if (handoff.kind === "idle") return handoff;
  if (handoff.kind === "pending") return atSubmissionOrigin(handoff.source, selection) ? handoff : { kind: "idle" };
  const observed = "target" in state ? state.target : null;
  if (observed === handoff.receipt.target) return handoff.arrived ? handoff : { ...handoff, arrived: true };
  return !handoff.arrived && atSubmissionOrigin(handoff.source, selection) ? handoff : { kind: "idle" };
}

export function textHandoffPlansPush<F extends TextFieldFeatureId>(handoff: TextDraftHandoff<F>, client: TextClient<F>, current: TextRunLocation, next: TextRunLocation): boolean {
  if (handoff.kind !== "accepted" || handoff.arrived || handoff.source.client !== client || handoff.receipt.target.client !== client
    || next.pathname !== current.pathname || textRunNavigationDiscardsInput(handoff.source, current)) return false;
  const expected = new URLSearchParams(current.search);
  expected.set("runId", handoff.receipt.target.runId);
  expected.set("organizationId", client.scope.organizationId);
  return new URLSearchParams(next.search).toString() === expected.toString();
}

export function textHandoffSeed<F extends TextFieldFeatureId>(handoff: TextDraftHandoff<F>, state: TextRunState<F>, target: TextEditorTarget<F> | null, generated: TextDraftByFeature[F]): TextEditorSeed<F> | undefined {
  return target !== null && handoff.kind === "accepted" && handoff.edits !== null && state.kind === "ready"
    && state.target === handoff.receipt.target && target.client === handoff.receipt.target.client && state.run.result?.reference === target.artifactId
    ? { target, value: applyTextDraftEdits<F>(generated, handoff.edits) } : undefined;
}
