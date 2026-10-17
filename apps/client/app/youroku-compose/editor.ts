import { useMemo, useRef, useState } from "react";
import { useLocation, useNavigationType } from "react-router";
import type { YourokuDraft } from "@minori/contracts";

import { useTextEditorTarget, type TextEditorSeed, type TextEditorState, type TextEditorTarget } from "../shared-form/persistent-editor";
import type { TextClient } from "../text-generation/client";
import { yourokuInheritedDraft, type YourokuResultView, type YourokuSource } from "./model";

interface Inheritance {
  readonly keepEditing: boolean;
  readonly fromRunId: string | null;
  readonly source: YourokuSource | null;
  readonly fromTarget: TextEditorTarget<"youroku"> | null;
  value: Readonly<YourokuDraft> | null;
  readonly manualEdits: Partial<YourokuDraft>;
  nextRunId: string | null;
}

export function useYourokuPersistentDraft(client: TextClient<"youroku">, runId: string | null, result: YourokuResultView) {
  const location = useLocation();
  const navigationType = useNavigationType();
  const previousLocation = useRef(location.key);
  const inheritance = useRef<Inheritance | null>(null);
  if (previousLocation.current !== location.key) {
    previousLocation.current = location.key;
    if (navigationType === "POP") inheritance.current = null;
  }
  const pending = inheritance.current;
  if (pending && runId !== pending.fromRunId && pending.nextRunId === null) pending.nextRunId = runId;
  const retaining = pending && (runId === pending.fromRunId || runId === pending.nextRunId) ? pending.source : null;
  const source = result.kind === "completed" ? result.source : retaining;
  const target = useTextEditorTarget(client, source?.artifactId ?? null);
  const currentTarget = useRef(target); currentTarget.current = target;
  const [state, setState] = useState<TextEditorState<"youroku"> | null>(null);
  const latest = useRef<TextEditorState<"youroku"> | null>(null);
  const initialDraft: TextEditorSeed<"youroku"> | undefined = useMemo(() => {
    const carry = inheritance.current;
    if (!target || !source || !carry || source.runId !== carry.nextRunId) return undefined;
    const value = carry.value ?? yourokuInheritedDraft(source.draft, carry.manualEdits);
    return { target, value };
  }, [target]);

  function onChange(next: TextEditorState<"youroku">) {
    if (next.target !== currentTarget.current) return;
    latest.current = next;
    const carry = inheritance.current;
    if (next.kind === "ready" && carry?.keepEditing && carry.fromTarget === next.target) carry.value = next.value;
    setState(next);
  }
  function prepare(keepEditing: boolean, manualEdits: Partial<YourokuDraft>) {
    const now = latest.current;
    if (target && (now?.kind !== "ready" || now.target !== target)) return false;
    inheritance.current = {
      keepEditing, fromRunId: runId, source, fromTarget: target, nextRunId: null,
      value: keepEditing && now?.kind === "ready" && now.target === target ? now.value : null,
      manualEdits: keepEditing && target === null ? manualEdits : {},
    };
    return true;
  }
  function allowRunChange(currentSearch: string, nextSearch: string, action: string) {
    const carry = inheritance.current;
    return action === "PUSH" && carry !== null && carry.nextRunId === null
      && new URLSearchParams(currentSearch).get("runId") === carry.fromRunId
      && new URLSearchParams(nextSearch).get("runId") !== null;
  }
  const currentState = state?.target === target ? state : null;
  return { source, target, initialDraft, onChange, prepare, allowRunChange,
    discard: () => { inheritance.current = null; },
    ready: target === null || currentState?.kind === "ready",
    dirty: currentState?.kind === "ready" && currentState.dirty };
}
