import { useCallback, useMemo, useRef } from "react";

import { isAbortError } from "../platform/abort.js";
import { browserConnectivity, type Connectivity } from "../platform/network.js";
import { useKeyedAbortScope } from "../platform/use-abort-scope.js";
import { useKeyedState } from "../platform/use-keyed-state.js";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import { useLatest } from "../platform/use-latest.js";

import {
  compareAiRunHistoryItems,
  fetchAiRun,
  fetchAiRunHistory,
  fetchAiRunRetryingUnavailable,
  isTerminalAiRunStatus,
  observeAiRunEvents,
  type AiRunCursorResetResult,
  type AiRunDetail,
  type AiRunDetailFetchResult,
  type AiRunEvent,
  type AiRunHistoryFilter,
  type AiRunHistoryItem,
  type AiRunHistoryPage,
  type AiRunObservationResult,
  type AiRunRequest,
  type AiRunRecord,
} from "./model";
import {
  updateAiRunHistoryEntry,
  type AiRunHistoryEntryChange,
  type AiRunHistoryEntryUpdateResult,
} from "./history-entry";
import { apiFetch } from "../platform/api-fetch.js";
import { notifyEntryUpdateSession, notifySession, type SessionCallbacks } from "./session-notice.js";

export type AiRunHistoryState =
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "ready"; page: AiRunHistoryPage; loadingMore: boolean }>
  | Readonly<{ kind: "error"; reason: AiRunHistoryPageError }>;

export type AiRunPageError =
  | "identity_unavailable"
  | "unauthorized"
  | "consent_required"
  | "forbidden"
  | "not_found"
  | "unavailable"
  | "identity_mismatch"
  | "invalid";

export type AiRunHistoryPageError = AiRunPageError;

export type AiRunDetailState =
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "ready"; run: AiRunRecord; detail: AiRunDetail; observing: boolean; refreshing: boolean }>
  | Readonly<{ kind: "error"; reason: AiRunPageError }>;

interface HistoryOptions {
  readonly enabled: boolean;
  readonly organizationId: string;
  readonly userId: string;
  readonly filter: AiRunHistoryFilter;
  readonly request?: AiRunRequest;
  readonly onUnauthorized?: () => void;
  readonly onConsentRequired?: () => void;
}

function historyError(result: Exclude<Awaited<ReturnType<typeof fetchAiRunHistory>>, { kind: "ready" }>): AiRunPageError {
  return result.kind;
}

function detailError(result: Exclude<AiRunDetailFetchResult, { kind: "ready" }>): AiRunPageError {
  return result.kind;
}

export function useAiRunHistory(options: HistoryOptions) {
  const { feature, from, to, archived } = options.filter;
  const filter = useMemo<AiRunHistoryFilter>(() => ({ feature, from, to, archived }), [feature, from, to, archived]);
  const key = JSON.stringify([options.enabled, options.organizationId, options.userId, filter]);
  const { state, publish, read } = useKeyedState<AiRunHistoryState>(key, { kind: "loading" });
  const requests = useKeyedAbortScope(key);
  const session = useLatest<SessionCallbacks>({ onUnauthorized: options.onUnauthorized, onConsentRequired: options.onConsentRequired });
  const request = options.request ?? apiFetch;
  const loadingMoreRef = useRef(false);

  const load = useCallback((controller: AbortController) => {
    void fetchAiRunHistory(request, options.organizationId, options.userId, { filter }, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.kind === "ready") {
          publish(key, { kind: "ready", page: result.page, loadingMore: false });
          return;
        }
        notifySession(session.current, result.kind, "history");
        publish(key, { kind: "error", reason: historyError(result) });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return;
        publish(key, { kind: "error", reason: "invalid" });
      });
  }, [key, options.organizationId, options.userId, filter, session, publish, request]);

  useKeyedSubscription(key, () => {
    if (read(key) !== null) publish(key, { kind: "loading" });
    if (options.enabled) load(requests.renew());
  });

  const refresh = useCallback(() => {
    requests.abort();
    publish(key, { kind: "loading" });
    if (options.enabled) load(requests.renew());
  }, [key, options.enabled, requests, load, publish]);

  const loadMore = useCallback(() => {
    const current = read(key);
    const controller = requests.current();
    if (
      !options.enabled ||
      current?.kind !== "ready" ||
      current.page.nextCursor === null ||
      controller === null ||
      loadingMoreRef.current
    ) return;
    publish(key, { ...current, loadingMore: true });
    loadingMoreRef.current = true;
    void fetchAiRunHistory(
      request,
      options.organizationId,
      options.userId,
      { filter, cursor: current.page.nextCursor },
      controller.signal,
    )
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.kind === "ready") {
          const latest = read(key);
          if (latest?.kind !== "ready") return;
          const existingIds = new Set(latest.page.items.map((item) => item.runId));
          const appended = result.page.items.filter((item) => !existingIds.has(item.runId));
          publish(key, {
            kind: "ready",
            loadingMore: false,
            page: {
              ...result.page,
              items: [...latest.page.items, ...appended],
            },
          });
        } else {
          notifySession(session.current, result.kind, "history");
          publish(key, { kind: "error", reason: historyError(result) });
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return;
        publish(key, { kind: "error", reason: "invalid" });
      })
      .finally(() => {
        loadingMoreRef.current = false;
      });
  }, [key, options.enabled, options.organizationId, options.userId, filter, session, requests, publish, read, request]);

  const latestKey = useLatest(key);

  const updateEntry = useCallback(async (
    item: AiRunHistoryItem,
    change: AiRunHistoryEntryChange,
  ): Promise<AiRunHistoryEntryUpdateResult> => {
    const result = await updateAiRunHistoryEntry(request, item, change);
    notifyEntryUpdateSession(session.current, result.kind);
    if (latestKey.current !== key) return result;
    const current = read(key);
    if (current?.kind !== "ready") return result;
    if (result.kind === "title_unavailable") {
      const expired = current.page.items.map((entry): AiRunHistoryItem => (
        entry.runId === item.runId ? { ...entry, resultAvailable: false, title: null } : entry
      ));
      publish(key, { ...current, page: { ...current.page, items: expired } });
      return result;
    }
    if (result.kind !== "ready") return result;
    const replaced = result.item.archived === filter.archived
      ? current.page.items.map((entry) => (entry.runId === result.item.runId ? result.item : entry))
      : current.page.items.filter((entry) => entry.runId !== result.item.runId);
    const items = change.pinned === undefined ? replaced : [...replaced].sort(compareAiRunHistoryItems);
    publish(key, { ...current, page: { ...current.page, items } });
    return result;
  }, [key, latestKey, filter.archived, session, publish, read, request]);

  return { state, refresh, loadMore, updateEntry };
}

interface DetailOptions {
  readonly enabled: boolean;
  readonly runId: string;
  readonly organizationId: string;
  readonly userId: string;
  readonly connectivity?: Connectivity;
  readonly onUnauthorized?: () => void;
  readonly onConsentRequired?: () => void;
}

function observationFailure(result: AiRunObservationResult): AiRunPageError | null {
  switch (result.kind) {
    case "unauthorized":
    case "consent_required":
    case "forbidden":
    case "not_found":
    case "identity_mismatch":
    case "invalid":
      return result.kind;
    default:
      return null;
  }
}

export function useAiRunDetail(options: DetailOptions) {
  const key = JSON.stringify([options.enabled, options.runId, options.organizationId, options.userId]);
  const { state, publish, read } = useKeyedState<AiRunDetailState>(key, { kind: "loading" });
  const requests = useKeyedAbortScope(key);
  const session = useLatest<SessionCallbacks>({ onUnauthorized: options.onUnauthorized, onConsentRequired: options.onConsentRequired });
  const connectivity = options.connectivity ?? browserConnectivity;

  const load = useCallback((controller: AbortController) => {
    const signal = controller.signal;
    void (async () => {
      const result = await fetchAiRun(apiFetch, options.runId, options.organizationId, options.userId, signal);
      if (signal.aborted) return;
      if (result.kind !== "ready") {
        notifySession(session.current, result.kind, "detail");
        publish(key, { kind: "error", reason: detailError(result) });
        return;
      }
      publish(key, { kind: "ready", run: result.run, detail: result.detail, observing: !isTerminalAiRunStatus(result.run.status), refreshing: false });
      if (isTerminalAiRunStatus(result.run.status)) return;

      let latestRun = result.run;
      let latestDetail = result.detail;
      const updateFromEvent = (event: AiRunEvent) => {
        if (signal.aborted) return;
        if (isTerminalAiRunStatus(event.status)) return;
        latestRun = { ...latestRun, status: event.status };
        publish(key, { kind: "ready", run: latestRun, detail: latestDetail, observing: true, refreshing: false });
      };
      const stopObserving = () => {
        publish(key, { kind: "ready", run: latestRun, detail: latestDetail, observing: false, refreshing: false });
      };
      const reSync = async (reason: "cursor_reset" | "terminal" | "gave_up"): Promise<AiRunCursorResetResult> => {
        const synced = await fetchAiRunRetryingUnavailable(apiFetch, options.runId, options.organizationId, options.userId, { signal, connectivity });
        if (signal.aborted) return false;
        if (synced.kind !== "ready") {
          if (synced.kind === "unavailable" && reason !== "terminal") stopObserving();
          else publish(key, { kind: "error", reason: detailError(synced) });
          return synced.kind === "identity_unavailable" ? "invalid" : synced.kind;
        }
        latestRun = synced.run;
        latestDetail = synced.detail;
        publish(key, {
          kind: "ready",
          run: latestRun,
          detail: latestDetail,
          observing: reason === "cursor_reset" && !isTerminalAiRunStatus(latestRun.status),
          refreshing: false,
        });
        return true;
      };
      const observed = await observeAiRunEvents({
        runId: options.runId,
        signal,
        connectivity,
        onEvent: updateFromEvent,
        onCursorReset: () => reSync("cursor_reset"),
      });
      if (signal.aborted) return;
      if (observed.kind === "terminal" || observed.kind === "exhausted" || observed.kind === "aborted") {
        const synced = await reSync(observed.kind === "terminal" ? "terminal" : "gave_up");
        if (typeof synced === "string") notifySession(session.current, synced, "detail");
        return;
      }
      if (observed.kind === "unavailable") {
        stopObserving();
        return;
      }
      const failure = observationFailure(observed);
      if (failure !== null) {
        notifySession(session.current, failure, "detail");
        publish(key, { kind: "error", reason: failure });
      }
    })().catch(() => {
      if (signal.aborted) return;
      publish(key, { kind: "error", reason: "invalid" });
    });
  }, [key, options.runId, options.organizationId, options.userId, connectivity, session, publish]);

  useKeyedSubscription(key, () => {
    if (read(key) !== null) publish(key, { kind: "loading" });
    if (options.enabled) load(requests.renew());
  });

  const refresh = useCallback(() => {
    requests.abort();
    const current = read(key);
    publish(key, current?.kind === "ready" ? { ...current, observing: false, refreshing: true } : { kind: "loading" });
    if (options.enabled) load(requests.renew());
  }, [key, options.enabled, requests, load, publish, read]);

  return { state, refresh };
}
