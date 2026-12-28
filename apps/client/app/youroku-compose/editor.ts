import { useMemo, useRef, useState } from "react";
import { useLocation } from "react-router";
import type { YourokuDraft } from "@minori/contracts";

import { useHandlerState } from "../platform/use-handler-state.js";
import { useLatest } from "../platform/use-latest.js";
import { textEditorUnsaved, useTextEditorTarget, type TextEditorState } from "../shared-form/persistent-editor";
import type { TextClient } from "../text-generation/client";
import type { TextRunReceipt, TextRunState, TextSubmissionResult } from "../text-generation/hooks";
import {
  acceptYourokuInheritance, beginYourokuInheritance, cancelYourokuInheritance, keepYourokuInheritanceOnNavigation, rememberYourokuEditorValue,
  yourokuInheritanceReachedRun, yourokuInheritanceSeed, yourokuInheritsManual, yourokuRunChangeAllowed, type YourokuInheritance,
} from "./inheritance";
import type { YourokuResultView } from "./model";

export function useYourokuPersistentDraft(client: TextClient<"youroku">, runId: string | null, runState: TextRunState<"youroku">, result: YourokuResultView, manualEdits: Partial<YourokuDraft>) {
  const location = useLocation();
  const [seenLocation, setSeenLocation] = useState(location.key);
  const inheritance = useHandlerState<YourokuInheritance | null>(null);
  const { latest: latestInheritance, set: setInheritance } = inheritance;
  const liveRun = useLatest({ client, runId });
  const latestManual = useLatest(manualEdits);
  let pending = inheritance.value;
  if (seenLocation !== location.key) {
    setSeenLocation(location.key);
    const kept = keepYourokuInheritanceOnNavigation(pending, { client, runId, runState });
    if (kept !== pending) {
      inheritance.adjustDuringRender(kept);
      pending = kept;
    }
  }
  const isAcceptedRun = yourokuInheritanceReachedRun(pending, runState);
  const retaining = pending && (runId === pending.fromRunId || isAcceptedRun) ? pending.source : null;
  const source = result.kind === "completed" ? result.source : retaining;
  const target = useTextEditorTarget(client, source?.artifactId ?? null);
  const liveTarget = useLatest(target);
  const [state, setState] = useState<TextEditorState<"youroku"> | null>(null);
  const latestEditor = useRef<TextEditorState<"youroku"> | null>(null);
  const initialDraft = useMemo(() => yourokuInheritanceSeed(pending, runState, target, source, manualEdits), [pending, runState, target, source, manualEdits]);

  function onChange(next: TextEditorState<"youroku">) {
    if (next.target !== target) return;
    latestEditor.current = next;
    const remembered = rememberYourokuEditorValue(latestInheritance.current, next);
    if (remembered !== latestInheritance.current) setInheritance(remembered);
    setState(next);
  }
  function idle() {
    const now = latestEditor.current;
    return target === null || (now?.kind === "ready" && now.target === target && now.operation === null);
  }
  function canNavigate() {
    const now = latestEditor.current;
    return target === null || now?.target !== target || now.kind !== "ready" || now.operation === null;
  }
  function prepare(keepEditing: boolean) {
    if (!idle()) return null;
    const attempt = beginYourokuInheritance(latestInheritance.current, { keepEditing, runId, source, target, editor: latestEditor.current });
    if (attempt !== null) setInheritance(attempt);
    return attempt;
  }
  function onAccepted(attempt: YourokuInheritance, receipt: TextRunReceipt<"youroku">): YourokuInheritance | null {
    const current = latestInheritance.current;
    const next = acceptYourokuInheritance(current, attempt, receipt, {
      client: liveRun.current.client, runId: liveRun.current.runId, target: liveTarget.current, editor: latestEditor.current, manualEdits: latestManual.current,
    }, client);
    if (next === current) return null;
    setInheritance(next);
    return next;
  }
  function cancelPreparation(attempt: YourokuInheritance) {
    const current = latestInheritance.current;
    const next = cancelYourokuInheritance(current, attempt);
    if (next !== current) setInheritance(next);
  }
  function settle(attempt: YourokuInheritance, outcome: TextSubmissionResult<"youroku">) {
    if (outcome.kind !== "accepted" && outcome.kind !== "acceptance_unknown") cancelPreparation(attempt);
  }
  function allowRunChange(currentSearch: string, nextSearch: string, action: string) {
    return yourokuRunChangeAllowed(latestInheritance.current, currentSearch, nextSearch, action);
  }
  const currentState = state?.target === target ? state : null;
  const unsaved = textEditorUnsaved(currentState, target);
  const savedState = target !== null && currentState?.kind === "ready" && currentState.operation === null && !unsaved ? currentState : null;
  return { source, target, initialDraft, onChange, prepare, onAccepted, settle, allowRunChange, idle, canNavigate, cancelPreparation,
    pendingAttempt: pending?.receipt === null ? pending : null,
    inheritsManual: yourokuInheritsManual(pending, runState),
    navigationReady: target === null || currentState?.kind !== "ready" || currentState.operation === null,
    discard: () => { setInheritance(null); },
    ready: target === null || (currentState?.kind === "ready" && currentState.operation === null),
    unsaved,
    savedDraftRunId: result.kind === "completed" && savedState !== null ? result.source.runId : null,
    savedDraft: result.kind === "completed" ? savedState?.value ?? null : null };
}
