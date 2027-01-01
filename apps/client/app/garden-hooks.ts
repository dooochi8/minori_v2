import { useCallback, useMemo, useRef, useState } from "react";

import {
  createGardenAttemptGuard,
  fetchGardens,
  selectGarden,
  toGardenState,
  type GardenFetchResult,
  type GardenRecheck,
  type GardenState,
} from "./garden-model";
import { gardenSelection } from "./garden-selection";
import { useCommittedValue } from "./platform/use-committed-value.js";
import { useIsMounted } from "./platform/use-is-mounted.js";
import { useKeyedSubscription } from "./platform/use-keyed-subscription.js";
import { useLatest } from "./platform/use-latest.js";
import { apiFetch } from "./platform/api-fetch.js";

const RECHECKS_SESSION = {
  ready: false,
  unconnected: false,
  failed: false,
  identity_unavailable: false,
  unauthorized: true,
  identity_mismatch: true,
} as const satisfies Record<GardenFetchResult["kind"], boolean>;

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
  const scopeRef = useLatest(options);
  const onUnauthorized = useLatest(options.onUnauthorized);
  const isMounted = useIsMounted();
  const selectionRef = useRef<{ identity: string | undefined; epoch: number; gardenId: string } | null>(null);
  const [guard] = useState(createGardenAttemptGuard);
  const controllerRef = useRef<AbortController | null>(null);
  const enabled = options.enabled !== false;
  const [trackedEnabled, setTrackedEnabled] = useState(enabled);
  if (trackedEnabled !== enabled) {
    setTrackedEnabled(enabled);
    if (!enabled) setRecord({ identity, epoch, state: { kind: "unconnected" } });
  }

  const publish = useCallback((nextState: GardenState) => {
    const next = { identity, epoch: gardenSelection.generation(), state: nextState };
    stateRef.current = next;
    if (nextState.kind === "ready") selectionRef.current = { identity, epoch: next.epoch, gardenId: nextState.selectedGardenId };
    setRecord(next);
  }, [identity]);

  const load = useCallback((presentation: "show_loading" | "keep_current"): Promise<GardenRecheck> => {
    if (!enabled) return Promise.resolve("kept");
    if (scopeRef.current.identityKey !== identity || gardenSelection.generation() !== epoch) return Promise.resolve("kept");
    const attempt = guard.begin();
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const keepCurrent = presentation === "keep_current" && stateRef.current.state.kind === "ready";
    if (!keepCurrent) publish({ kind: "loading" });

    return fetchGardens(apiFetch, controller.signal, identity)
      .then((result): GardenRecheck => {
        if (!guard.isCurrent(attempt) || controller.signal.aborted ||
          scopeRef.current.enabled === false || scopeRef.current.identityKey !== identity ||
          gardenSelection.generation() !== epoch) return "kept";
        if (RECHECKS_SESSION[result.kind]) {
          if (identity) gardenSelection.clear(identity);
          selectionRef.current = null;
          publish(toGardenState(result));
          onUnauthorized.current?.();
          return "kept";
        }
        if (keepCurrent && result.kind === "failed") return "kept";
        const selected = selectionRef.current;
        const previousId = selected !== null && selected.identity === identity && selected.epoch === epoch
          ? selected.gardenId : identity ? gardenSelection.read(identity) : undefined;
        if (result.kind === "ready" && previousId && !result.gardens.some((garden) => garden.id === previousId)) {
          selectionRef.current = null;
          if (identity) gardenSelection.forget(identity);
        }
        publish(toGardenState(result, previousId));
        return "updated";
      })
      .catch((error: unknown): GardenRecheck => {
        if (
          guard.isCurrent(attempt) &&
          !controller.signal.aborted &&
          scopeRef.current.enabled !== false && scopeRef.current.identityKey === identity &&
          gardenSelection.generation() === epoch &&
          !(error instanceof DOMException && error.name === "AbortError") &&
          !keepCurrent
        ) {
          publish(toGardenState({ kind: "failed", message: "園情報を取得できませんでした。時間をおいて再度お試しください。" }));
        }
        return "kept";
      });
  }, [enabled, scopeRef, guard, onUnauthorized, publish, identity, epoch]);
  const refresh = useCallback(() => { void load("show_loading"); }, [load]);
  const revalidate = useCallback(() => load("keep_current"), [load]);

  const prepareChoice = useCallback((fromGardenId: string, toGardenId: string): GardenChoice | null => {
    let consumed = false;
    const isCurrent = () => !consumed && isMounted() && scopeRef.current.enabled !== false &&
      scopeRef.current.identityKey === identity && !!identity && gardenSelection.generation() === epoch &&
      stateRef.current.identity === identity && stateRef.current.epoch === epoch &&
      stateRef.current.state.kind === "ready" && fromGardenId !== toGardenId &&
      stateRef.current.state.gardens.some((garden) => garden.id === fromGardenId) &&
      stateRef.current.state.gardens.some((garden) => garden.id === toGardenId);
    if (!isCurrent()) return null;
    return {
      fromGardenId, toGardenId, isCurrent,
      commit() {
        if (!isCurrent() || !identity) return false;
        consumed = true;
        const next = selectGarden(stateRef.current.state, toGardenId);
        if (gardenSelection.write(identity, toGardenId) === "invalid") return false;
        publish(next);
        return true;
      },
    };
  }, [identity, epoch, publish, isMounted, scopeRef]);

  const choose = useCallback((gardenId: string) => {
    if (record.state.kind === "ready") prepareChoice(record.state.selectedGardenId, gardenId)?.commit();
  }, [prepareChoice, record]);

  useKeyedSubscription(JSON.stringify([enabled, identity, epoch]), (signal) => {
    signal.addEventListener("abort", () => {
      guard.invalidate();
      controllerRef.current?.abort();
    }, { once: true });
    if (enabled) refresh();
  });

  const state: GardenState = options.enabled === false ? { kind: "unconnected" }
    : record.identity === identity && record.epoch === epoch ? record.state : { kind: "loading" };
  return { state, refresh, revalidate, choose, prepareChoice };
}

export function useDisplayedGardenChoice(
  gardens: ReturnType<typeof useGardens>,
  displayedState: GardenState,
  location: GardenChoiceLocation,
): PrepareGardenChoice {
  const fromGardenId = displayedState.kind === "ready" ? displayedState.selectedGardenId : null;
  const prepare = gardens.prepareChoice;
  const context = useMemo(
    () => ({ prepare, fromGardenId, key: location.key, pathname: location.pathname, search: location.search, hash: location.hash }),
    [prepare, fromGardenId, location.key, location.pathname, location.search, location.hash],
  );
  const committedRef = useCommittedValue(context);

  return useCallback((toGardenId) => {
    const committed = committedRef.current;
    if (!committed || committed !== context || fromGardenId === null) return null;
    const choice = prepare(fromGardenId, toGardenId);
    if (!choice) return null;
    const isCurrent = () => committedRef.current === committed && choice.isCurrent();
    return {
      fromGardenId, toGardenId, isCurrent,
      commit: () => isCurrent() && choice.commit(),
    };
  }, [committedRef, context, fromGardenId, prepare]);
}
