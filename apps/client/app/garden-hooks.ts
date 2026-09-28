import { useCallback, useEffect, useRef, useState } from "react";

import {
  createGardenAttemptGuard,
  fetchGardens,
  selectGarden,
  toGardenState,
  type GardenState,
} from "./garden-model";

export interface UseGardensOptions {
  readonly enabled?: boolean;
  /** Server response identity must match the current authenticated Session. */
  readonly identityKey?: string;
  readonly onUnauthorized?: () => void;
}

export function useGardens(options: UseGardensOptions = {}) {
  const [state, setState] = useState<GardenState>({ kind: "loading" });
  const stateRef = useRef<GardenState>(state);
  const guardRef = useRef(createGardenAttemptGuard());
  const controllerRef = useRef<AbortController | null>(null);

  const publish = useCallback((nextState: GardenState) => {
    stateRef.current = nextState;
    setState(nextState);
  }, []);

  const refresh = useCallback(() => {
    if (options.enabled === false) return;
    const previousId =
      stateRef.current.kind === "ready"
        ? stateRef.current.selectedGardenId
        : undefined;
    const attempt = guardRef.current.begin();
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    publish({ kind: "loading" });

    void fetchGardens(fetch, controller.signal, options.identityKey)
      .then((result) => {
        if (!guardRef.current.isCurrent(attempt) || controller.signal.aborted) return;
        if (result.kind === "unauthorized" || result.kind === "identity_mismatch") {
          options.onUnauthorized?.();
          return;
        }
        publish(toGardenState(result, previousId));
      })
      .catch((error: unknown) => {
        if (
          guardRef.current.isCurrent(attempt) &&
          !controller.signal.aborted &&
          !(error instanceof DOMException && error.name === "AbortError")
        ) {
          publish(toGardenState({ kind: "failed", message: "園情報を取得できませんでした。時間をおいて再度お試しください。" }));
        }
      });
  }, [options.enabled, options.identityKey, options.onUnauthorized, publish]);

  const choose = useCallback((gardenId: string) => {
    publish(selectGarden(stateRef.current, gardenId));
  }, [publish]);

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

  return { state, refresh, choose };
}
