import { useCallback, useEffect, useRef, useState } from "react";

import {
  fetchAiRun,
  fetchAiRunHistory,
  observeAiRunEvents,
  type AiRunCursorResetResult,
  type AiRunDetailFetchResult,
  type AiRunEvent,
  type AiRunHistoryPage,
  type AiRunObservationResult,
  type AiRunRecord,
} from "./model";

export type AiRunHistoryState =
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "ready"; page: AiRunHistoryPage; loadingMore: boolean }>
  | Readonly<{ kind: "error"; reason: AiRunHistoryPageError }>;

export type AiRunPageError =
  | "identity_unavailable"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "unavailable"
  | "identity_mismatch"
  | "invalid";

export type AiRunHistoryPageError = AiRunPageError;

export type AiRunDetailState =
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "ready"; run: AiRunRecord; observing: boolean }>
  | Readonly<{ kind: "error"; reason: AiRunPageError }>;

interface HistoryOptions {
  readonly enabled: boolean;
  readonly organizationId: string;
  readonly userId: string;
  readonly onUnauthorized?: () => void;
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function historyError(result: Exclude<Awaited<ReturnType<typeof fetchAiRunHistory>>, { kind: "ready" }>): AiRunPageError {
  return result.kind;
}

function detailError(result: Exclude<AiRunDetailFetchResult, { kind: "ready" }>): AiRunPageError {
  return result.kind;
}

export function useAiRunHistory(options: HistoryOptions) {
  const [state, setState] = useState<AiRunHistoryState>({ kind: "loading" });
  const stateRef = useRef(state);
  const attemptRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const loadingMoreRef = useRef(false);

  const publish = useCallback((next: AiRunHistoryState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const refresh = useCallback(() => {
    attemptRef.current += 1;
    const attempt = attemptRef.current;
    controllerRef.current?.abort();
    if (!options.enabled) {
      publish({ kind: "loading" });
      return;
    }
    const controller = new AbortController();
    controllerRef.current = controller;
    publish({ kind: "loading" });
    void fetchAiRunHistory(fetch, options.organizationId, options.userId, null, controller.signal)
      .then((result) => {
        if (attemptRef.current !== attempt || controller.signal.aborted) return;
        if (result.kind === "ready") {
          publish({ kind: "ready", page: result.page, loadingMore: false });
          return;
        }
        if (result.kind === "unauthorized" || result.kind === "identity_mismatch") {
          options.onUnauthorized?.();
        }
        publish({ kind: "error", reason: historyError(result) });
      })
      .catch((error: unknown) => {
        if (attemptRef.current !== attempt || controller.signal.aborted || isAbortError(error)) return;
        publish({ kind: "error", reason: "invalid" });
      });
  }, [options.enabled, options.organizationId, options.userId, options.onUnauthorized, publish]);

  const loadMore = useCallback(() => {
    const current = stateRef.current;
    if (
      !options.enabled ||
      current.kind !== "ready" ||
      current.page.nextCursor === null ||
      loadingMoreRef.current
    ) return;
    loadingMoreRef.current = true;
    publish({ ...current, loadingMore: true });
    const attempt = attemptRef.current;
    const controller = controllerRef.current ?? new AbortController();
    void fetchAiRunHistory(
      fetch,
      options.organizationId,
      options.userId,
      current.page.nextCursor,
      controller.signal,
    )
      .then((result) => {
        if (attemptRef.current !== attempt || controller.signal.aborted) return;
        if (result.kind === "ready") {
          const existingIds = new Set(current.page.items.map((item) => item.runId));
          const appended = result.page.items.filter((item) => !existingIds.has(item.runId));
          publish({
            kind: "ready",
            loadingMore: false,
            page: {
              ...result.page,
              items: [...current.page.items, ...appended],
            },
          });
        } else {
          if (result.kind === "unauthorized" || result.kind === "identity_mismatch") {
            options.onUnauthorized?.();
          }
          publish({ kind: "error", reason: historyError(result) });
        }
      })
      .catch((error: unknown) => {
        if (attemptRef.current !== attempt || controller.signal.aborted || isAbortError(error)) return;
        publish({ kind: "error", reason: "invalid" });
      })
      .finally(() => {
        loadingMoreRef.current = false;
      });
  }, [options.enabled, options.organizationId, options.userId, options.onUnauthorized, publish]);

  useEffect(() => {
    refresh();
    return () => {
      attemptRef.current += 1;
      controllerRef.current?.abort();
    };
  }, [refresh]);

  return { state, refresh, loadMore };
}

interface DetailOptions {
  readonly enabled: boolean;
  readonly runId: string;
  readonly organizationId: string;
  readonly userId: string;
  readonly onUnauthorized?: () => void;
}

function isTerminal(run: AiRunRecord): boolean {
  return run.status === "succeeded" || run.status === "failed" || run.status === "cancelled";
}

function observationFailure(result: AiRunObservationResult): AiRunPageError | null {
  switch (result.kind) {
    case "unauthorized":
    case "forbidden":
    case "not_found":
    case "unavailable":
    case "identity_mismatch":
    case "invalid":
      return result.kind;
    default:
      return null;
  }
}

export function useAiRunDetail(options: DetailOptions) {
  const [state, setState] = useState<AiRunDetailState>({ kind: "loading" });
  const stateRef = useRef(state);
  const attemptRef = useRef(0);
  const detailControllerRef = useRef<AbortController | null>(null);
  const observationControllerRef = useRef<AbortController | null>(null);

  const publish = useCallback((next: AiRunDetailState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  const refresh = useCallback(() => {
    attemptRef.current += 1;
    const attempt = attemptRef.current;
    detailControllerRef.current?.abort();
    observationControllerRef.current?.abort();
    if (!options.enabled) {
      publish({ kind: "loading" });
      return;
    }
    const controller = new AbortController();
    detailControllerRef.current = controller;
    publish({ kind: "loading" });

    void (async () => {
      let result = await fetchAiRun(
        fetch,
        options.runId,
        options.organizationId,
        options.userId,
        controller.signal,
      );
      if (attemptRef.current !== attempt || controller.signal.aborted) return;
      if (result.kind !== "ready") {
        if (result.kind === "unauthorized" || result.kind === "identity_mismatch") {
          options.onUnauthorized?.();
        }
        publish({ kind: "error", reason: detailError(result) });
        return;
      }
      publish({ kind: "ready", run: result.run, observing: !isTerminal(result.run) });
      if (isTerminal(result.run)) return;

      const observationController = new AbortController();
      observationControllerRef.current = observationController;
      let latestRun = result.run;
      const updateFromEvent = (event: AiRunEvent) => {
        if (attemptRef.current !== attempt || observationController.signal.aborted) return;
        if (event.status === "succeeded" || event.status === "failed" || event.status === "cancelled") return;
        latestRun = { ...latestRun, status: event.status };
        publish({ kind: "ready", run: latestRun, observing: true });
      };
      const reSync = async (): Promise<AiRunCursorResetResult> => {
        const synced = await fetchAiRun(
          fetch,
          options.runId,
          options.organizationId,
          options.userId,
          observationController.signal,
        );
        if (attemptRef.current !== attempt || observationController.signal.aborted) return false;
        if (synced.kind !== "ready") {
          publish({ kind: "error", reason: detailError(synced) });
          return synced.kind === "identity_unavailable" ? "invalid" : synced.kind;
        }
        latestRun = synced.run;
        publish({ kind: "ready", run: latestRun, observing: !isTerminal(latestRun) });
        return true;
      };
      const observed = await observeAiRunEvents({
        runId: options.runId,
        signal: observationController.signal,
        onEvent: updateFromEvent,
        onCursorReset: reSync,
      });
      if (attemptRef.current !== attempt || observationController.signal.aborted) return;
      if (observed.kind === "terminal") {
        const synced = await reSync();
        if (synced === "unauthorized" || synced === "identity_mismatch") {
          options.onUnauthorized?.();
        }
        return;
      }
      const failure = observationFailure(observed);
      if (failure !== null) {
        if (failure === "unauthorized" || failure === "identity_mismatch") {
          options.onUnauthorized?.();
        }
        publish({ kind: "error", reason: failure });
        return;
      }
      if (stateRef.current.kind === "ready") {
        publish({ kind: "ready", run: latestRun, observing: false });
      }
    })().catch((error: unknown) => {
      if (attemptRef.current !== attempt || controller.signal.aborted || isAbortError(error)) return;
      publish({ kind: "error", reason: "invalid" });
    });
  }, [options.enabled, options.runId, options.organizationId, options.userId, options.onUnauthorized, publish]);

  useEffect(() => {
    refresh();
    return () => {
      attemptRef.current += 1;
      detailControllerRef.current?.abort();
      observationControllerRef.current?.abort();
    };
  }, [refresh]);

  return { state, refresh };
}
