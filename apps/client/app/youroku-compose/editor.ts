import { useMemo, useRef, useState } from "react";
import { useLocation, useNavigationType } from "react-router";
import type { YourokuDraft } from "@minori/contracts";

import { useTextEditorTarget, type TextEditorSeed, type TextEditorState, type TextEditorTarget } from "../shared-form/persistent-editor";
import type { TextClient } from "../text-generation/client";
import type { TextRunReceipt, TextRunState } from "../text-generation/hooks";
import { yourokuInheritedDraft, type YourokuResultView, type YourokuSource } from "./model";

interface Inheritance {
  previous: Inheritance | null;
  readonly keepEditing: boolean;
  readonly fromRunId: string | null;
  readonly source: YourokuSource | null;
  readonly fromTarget: TextEditorTarget<"youroku"> | null;
  value: Readonly<YourokuDraft> | null;
  manualEdits: Partial<YourokuDraft>;
  receipt: TextRunReceipt<"youroku"> | null;
}

export function useYourokuPersistentDraft(client: TextClient<"youroku">, runId: string | null, runState: TextRunState<"youroku">, result: YourokuResultView, manualEdits: Partial<YourokuDraft>) {
  const location = useLocation();
  const navigationType = useNavigationType();
  const previousLocation = useRef(location.key);
  const inheritance = useRef<Inheritance | null>(null);
  const manual = useRef(manualEdits); manual.current = manualEdits;
  if (previousLocation.current !== location.key) {
    previousLocation.current = location.key;
    if (navigationType === "POP") inheritance.current = null;
  }
  const pending = inheritance.current;
  const observedTarget = "target" in runState ? runState.target : null;
  const isAcceptedRun = pending?.receipt !== null && pending?.receipt !== undefined && pending.receipt.target === observedTarget;
  if (pending?.keepEditing && pending.fromTarget === null && isAcceptedRun) pending.manualEdits = manual.current;
  const retaining = pending && (runId === pending.fromRunId || isAcceptedRun) ? pending.source : null;
  const source = result.kind === "completed" ? result.source : retaining;
  const target = useTextEditorTarget(client, source?.artifactId ?? null);
  const currentTarget = useRef(target); currentTarget.current = target;
  const [state, setState] = useState<TextEditorState<"youroku"> | null>(null);
  const latest = useRef<TextEditorState<"youroku"> | null>(null);
  const initialDraft: TextEditorSeed<"youroku"> | undefined = useMemo(() => {
    const carry = inheritance.current;
    if (!target || !source || !carry?.keepEditing || runState.kind !== "ready" || carry.receipt?.target !== runState.target || runState.run.result?.reference !== target.artifactId) return undefined;
    return { target, value: carry.value ?? yourokuInheritedDraft(source.draft, carry.manualEdits) };
  }, [target, runState]);

  function onChange(next: TextEditorState<"youroku">) {
    if (next.target !== currentTarget.current) return;
    latest.current = next;
    const carry = inheritance.current;
    if (next.kind === "ready" && carry?.keepEditing && carry.fromTarget === next.target) carry.value = next.value;
    setState(next);
  }
  function idle() {
    const now = latest.current;
    return target === null || (now?.kind === "ready" && now.target === target && now.operation === null);
  }
  function canNavigate() {
    const now = latest.current;
    return target === null || now?.target !== target || now.kind !== "ready" || now.operation === null;
  }
  function prepare(keepEditing: boolean) {
    if (!idle()) return false;
    const now = latest.current;
    inheritance.current = {
      previous: inheritance.current, keepEditing, fromRunId: runId, source, fromTarget: target, receipt: null, manualEdits: {},
      value: keepEditing && now?.kind === "ready" && now.target === target ? now.value : null,
    };
    return true;
  }
  function onAccepted(receipt: TextRunReceipt<"youroku">) {
    const carry = inheritance.current;
    if (!carry || receipt.target.client !== client || receipt.parentRunId !== carry.fromRunId) return;
    carry.previous = null;
    carry.receipt = receipt;
    carry.manualEdits = carry.keepEditing ? manual.current : {};
    const now = latest.current;
    if (carry.keepEditing && now?.kind === "ready" && now.target === carry.fromTarget) carry.value = now.value;
  }
  function allowRunChange(currentSearch: string, nextSearch: string, action: string) {
    const carry = inheritance.current;
    return action === "PUSH" && carry?.receipt !== null && carry?.receipt !== undefined
      && new URLSearchParams(currentSearch).get("runId") === carry.fromRunId
      && new URLSearchParams(nextSearch).get("runId") === carry.receipt.target.runId;
  }
  const currentState = state?.target === target ? state : null;
  return { source, target, initialDraft, onChange, prepare, onAccepted, allowRunChange, idle, canNavigate,
    cancelPreparation: () => { const carry = inheritance.current; if (carry?.receipt === null) inheritance.current = carry.previous; },
    inheritsManual: pending?.keepEditing === true && pending.fromTarget === null && isAcceptedRun,
    navigationReady: target === null || currentState?.kind !== "ready" || currentState.operation === null,
    discard: () => { inheritance.current = null; },
    ready: target === null || (currentState?.kind === "ready" && currentState.operation === null),
    dirty: currentState?.kind === "ready" && currentState.dirty };
}
