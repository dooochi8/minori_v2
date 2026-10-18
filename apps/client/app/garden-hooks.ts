import { useCallback, useEffect, useRef, useState } from "react";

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

export function useGardens(options: UseGardensOptions = {}) {
  const identity = options.identityKey;
  const epoch = gardenSelection.generation();
  const [record, setRecord] = useState<{ identity: string | undefined; epoch: number; state: GardenState }>({ identity, epoch, state: { kind: "loading" } });
  const stateRef = useRef(record);
  const scopeRef = useRef(options);
  scopeRef.current = options;
  const mountedRef = useRef(false);
  const selectionRef = useRef<{ identity: string | undefined; epoch: number; gardenId: string } | null>(null);
  const guardRef = useRef(createGardenAttemptGuard());
  const controllerRef = useRef<AbortController | null>(null);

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

  const choose = useCallback((gardenId: string) => {
    if (!mountedRef.current || scopeRef.current.enabled === false || scopeRef.current.identityKey !== identity ||
      !identity || gardenSelection.generation() !== epoch || stateRef.current !== record ||
      record.identity !== identity || record.epoch !== epoch || record.state.kind !== "ready" ||
      record.state.selectedGardenId === gardenId) return;
    const next = selectGarden(record.state, gardenId);
    if (next === record.state) return;
    gardenSelection.write(identity, gardenId);
    publish(next);
  }, [record, identity, epoch, publish]);

  useEffect(() => {
    mountedRef.current = true;
    if (options.enabled === false) {
      guardRef.current.invalidate();
      controllerRef.current?.abort();
      publish({ kind: "unconnected" });
      return;
    }
    refresh();
    return () => {
      mountedRef.current = false;
      guardRef.current.invalidate();
      controllerRef.current?.abort();
    };
  }, [options.enabled, options.identityKey, publish, refresh]);

  const state: GardenState = options.enabled === false ? { kind: "unconnected" }
    : record.identity === identity && record.epoch === epoch ? record.state : { kind: "loading" };
  return { state, refresh, choose };
}
