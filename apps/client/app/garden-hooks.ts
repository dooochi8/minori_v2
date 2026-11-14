import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import {
  createGardenAttemptGuard,
  fetchGardens,
  selectGarden,
  toGardenState,
  type GardenState,
} from "./garden-model";
import { gardenSelection } from "./garden-selection";

export interface UseGardensOptions {
  readonly enabled?: boolean;
  /** Server response identity must match the current authenticated Session. */
  readonly identityKey?: string;
  readonly onUnauthorized?: () => void;
}

export interface GardenChoice {
  readonly fromGardenId: string;
  readonly toGardenId: string;
  isCurrent(): boolean;
  /** Accepts the choice in memory; true does not guarantee physical storage. */
  commit(): boolean;
}

export type PrepareGardenChoice = (toGardenId: string) => GardenChoice | null;

export interface GardenChoiceLocation {
  readonly key: string;
  readonly pathname: string;
  readonly search: string;
  readonly hash: string;
}

export function useGardens(options: UseGardensOptions = {}) {
  const identity = options.identityKey;
  const epoch = gardenSelection.generation();
  const [record, setRecord] = useState<{ identity: string | undefined; epoch: number; state: GardenState }>({ identity, epoch, state: { kind: "loading" } });
  const stateRef = useRef(record);
  const scopeRef = useRef(options);
  const mountedRef = useRef(false);
  const selectionRef = useRef<{ identity: string | undefined; epoch: number; gardenId: string } | null>(null);
  const guardRef = useRef(createGardenAttemptGuard());
  const controllerRef = useRef<AbortController | null>(null);

  useLayoutEffect(() => {
    scopeRef.current = options;
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, [options]);

  const publish = useCallback((nextState: GardenState) => {
    const next = { identity, epoch: gardenSelection.generation(), state: nextState };
    stateRef.current = next;
    if (nextState.kind === "ready") selectionRef.current = { identity, epoch: next.epoch, gardenId: nextState.selectedGardenId };
    setRecord(next);
  }, [identity]);

  const refresh = useCallback(() => {
    if (options.enabled === false) return;
    if (scopeRef.current.identityKey !== identity || gardenSelection.generation() !== epoch) return;
    const attempt = guardRef.current.begin();
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    publish({ kind: "loading" });

    void fetchGardens(fetch, controller.signal, options.identityKey)
      .then((result) => {
        if (!guardRef.current.isCurrent(attempt) || controller.signal.aborted ||
          scopeRef.current.enabled === false || scopeRef.current.identityKey !== identity ||
          gardenSelection.generation() !== epoch) return;
        if (result.kind === "unauthorized" || result.kind === "identity_mismatch") {
          if (identity) gardenSelection.clear(identity);
          selectionRef.current = null;
          publish(toGardenState(result));
          options.onUnauthorized?.();
          return;
        }
        const selected = selectionRef.current;
        const previousId = selected !== null && selected.identity === identity && selected.epoch === epoch
          ? selected.gardenId : identity ? gardenSelection.read(identity) : undefined;
        if (result.kind === "ready" && previousId && !result.gardens.some((garden) => garden.id === previousId)) {
          selectionRef.current = null;
          if (identity) gardenSelection.forget(identity);
        }
        publish(toGardenState(result, previousId));
      })
      .catch((error: unknown) => {
        if (
          guardRef.current.isCurrent(attempt) &&
          !controller.signal.aborted &&
          scopeRef.current.enabled !== false && scopeRef.current.identityKey === identity &&
          gardenSelection.generation() === epoch &&
          !(error instanceof DOMException && error.name === "AbortError")
        ) {
          publish(toGardenState({ kind: "failed", message: "園情報を取得できませんでした。時間をおいて再度お試しください。" }));
        }
      });
  }, [options.enabled, options.identityKey, options.onUnauthorized, publish, identity, epoch]);

  const prepareChoice = useCallback((fromGardenId: string, toGardenId: string): GardenChoice | null => {
    let consumed = false;
    const isCurrent = () => !consumed && mountedRef.current && scopeRef.current.enabled !== false &&
      scopeRef.current.identityKey === identity && !!identity && gardenSelection.generation() === epoch &&
      stateRef.current === record && record.identity === identity && record.epoch === epoch &&
      record.state.kind === "ready" && fromGardenId !== toGardenId &&
      record.state.gardens.some((garden) => garden.id === fromGardenId) &&
      record.state.gardens.some((garden) => garden.id === toGardenId);
    if (!isCurrent()) return null;
    return {
      fromGardenId, toGardenId, isCurrent,
      commit() {
        if (!isCurrent() || !identity) return false;
        consumed = true;
        const next = selectGarden(record.state, toGardenId);
        if (gardenSelection.write(identity, toGardenId) === "invalid") return false;
        publish(next);
        return true;
      },
    };
  }, [record, identity, epoch, publish]);

  const choose = useCallback((gardenId: string) => {
    if (record.state.kind === "ready") prepareChoice(record.state.selectedGardenId, gardenId)?.commit();
  }, [prepareChoice, record]);

  useEffect(() => {
    if (options.enabled === false) {
      guardRef.current.invalidate();
      controllerRef.current?.abort();
      publish({ kind: "unconnected" });
      return;
    }
    refresh();
    return () => {
      guardRef.current.invalidate();
      controllerRef.current?.abort();
    };
  }, [options.enabled, options.identityKey, publish, refresh]);

  const state: GardenState = options.enabled === false ? { kind: "unconnected" }
    : record.identity === identity && record.epoch === epoch ? record.state : { kind: "loading" };
  return { state, refresh, choose, prepareChoice };
}

export function useDisplayedGardenChoice(
  gardens: ReturnType<typeof useGardens>,
  displayedState: GardenState,
  location: GardenChoiceLocation,
): PrepareGardenChoice {
  const fromGardenId = displayedState.kind === "ready" ? displayedState.selectedGardenId : null;
  const prepare = gardens.prepareChoice;
  const token = useMemo(() => ({}), [prepare, fromGardenId, location.key, location.pathname, location.search, location.hash]);
  const committedRef = useRef<{ token: object } | null>(null);

  useLayoutEffect(() => {
    const committed = { token };
    committedRef.current = committed;
    return () => { if (committedRef.current === committed) committedRef.current = null; };
  }, [token]);

  return useCallback((toGardenId) => {
    const committed = committedRef.current;
    if (!committed || committed.token !== token || fromGardenId === null) return null;
    const choice = prepare(fromGardenId, toGardenId);
    if (!choice) return null;
    const isCurrent = () => committedRef.current === committed && choice.isCurrent();
    return {
      fromGardenId, toGardenId, isCurrent,
      commit: () => isCurrent() && choice.commit(),
    };
  }, [token, fromGardenId, prepare]);
}
