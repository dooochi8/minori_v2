import { useCallback } from "react";
import type { ActiveTextShare } from "@minori/contracts";

import { isAbortError } from "../platform/abort.js";
import { useKeyedAbortScope } from "../platform/use-abort-scope.js";
import { useKeyedState } from "../platform/use-keyed-state.js";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import { useLatest } from "../platform/use-latest.js";

import {
  fetchSharedArtifact,
  fetchSharedArtifactPage,
  revokeSharedArtifact,
  rechecksSession,
  type SharedArtifactError,
  type SharedArtifactPage,
  type SharedArtifactRevokeError,
} from "./model";
import { apiFetch } from "../platform/api-fetch.js";

export type SharedArtifactListState =
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "ready"; page: SharedArtifactPage; loadingMore: boolean; loadMoreError: SharedArtifactError | null }>
  | Readonly<{ kind: "error"; reason: SharedArtifactError }>;

export type SharedArtifactDetailState =
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "ready"; share: ActiveTextShare; revoking: boolean; revokeError: SharedArtifactRevokeError | null }>
  | Readonly<{ kind: "revoked" }>
  | Readonly<{ kind: "error"; reason: SharedArtifactError }>;

interface ListOptions {
  readonly enabled: boolean;
  readonly organizationId: string;
  readonly userId: string;
  readonly onSessionRecheck?: () => void;
}

interface DetailOptions extends ListOptions {
  readonly shareId: string;
}

export function useSharedArtifactList(options: ListOptions) {
  const key = JSON.stringify([options.enabled, options.organizationId, options.userId]);
  const { state, publish, read } = useKeyedState<SharedArtifactListState>(key, { kind: "loading" });
  const requests = useKeyedAbortScope(key);
  const onSessionRecheck = useLatest(options.onSessionRecheck);

  const load = useCallback((controller: AbortController) => {
    void fetchSharedArtifactPage(apiFetch, { organizationId: options.organizationId, userId: options.userId }, null, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.kind === "ready") {
          publish(key, { kind: "ready", page: result.value, loadingMore: false, loadMoreError: null });
          return;
        }
        if (rechecksSession(result.reason)) onSessionRecheck.current?.();
        publish(key, { kind: "error", reason: result.reason });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return;
        publish(key, { kind: "error", reason: "invalid" });
      });
  }, [key, options.organizationId, options.userId, onSessionRecheck, publish]);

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
    if (!options.enabled || current?.kind !== "ready" || current.loadingMore || current.page.nextCursor === null || controller === null) return;
    publish(key, { ...current, loadingMore: true, loadMoreError: null });
    void fetchSharedArtifactPage(apiFetch, { organizationId: options.organizationId, userId: options.userId }, current.page.nextCursor, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.kind === "ready") {
          const existingIds = new Set(current.page.items.map((item) => item.id));
          publish(key, {
            kind: "ready",
            loadingMore: false,
            loadMoreError: null,
            page: {
              ...result.value,
              items: [...current.page.items, ...result.value.items.filter((item) => !existingIds.has(item.id))],
              skipped: current.page.skipped + result.value.skipped,
            },
          });
          return;
        }
        if (rechecksSession(result.reason)) onSessionRecheck.current?.();
        publish(key, { ...current, loadingMore: false, loadMoreError: result.reason });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return;
        publish(key, { ...current, loadingMore: false, loadMoreError: "invalid" });
      });
  }, [key, options.enabled, options.organizationId, options.userId, onSessionRecheck, requests, publish, read]);

  return { state, refresh, loadMore };
}

export function useSharedArtifactDetail(options: DetailOptions) {
  const key = JSON.stringify([options.enabled, options.shareId, options.organizationId, options.userId]);
  const { state, publish, read } = useKeyedState<SharedArtifactDetailState>(key, { kind: "loading" });
  const requests = useKeyedAbortScope(key);
  const onSessionRecheck = useLatest(options.onSessionRecheck);

  const load = useCallback((controller: AbortController) => {
    void fetchSharedArtifact(apiFetch, { organizationId: options.organizationId, userId: options.userId }, options.shareId, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.kind === "ready") {
          publish(key, { kind: "ready", share: result.value, revoking: false, revokeError: null });
          return;
        }
        if (rechecksSession(result.reason)) onSessionRecheck.current?.();
        publish(key, { kind: "error", reason: result.reason });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return;
        publish(key, { kind: "error", reason: "invalid" });
      });
  }, [key, options.organizationId, options.userId, options.shareId, onSessionRecheck, publish]);

  useKeyedSubscription(key, () => {
    if (read(key) !== null) publish(key, { kind: "loading" });
    if (options.enabled) load(requests.renew());
  });

  const refresh = useCallback(() => {
    requests.abort();
    publish(key, { kind: "loading" });
    if (options.enabled) load(requests.renew());
  }, [key, options.enabled, requests, load, publish]);

  const revoke = useCallback(() => {
    const current = read(key);
    const controller = requests.current();
    if (!options.enabled || current?.kind !== "ready" || current.revoking || controller === null) return;
    publish(key, { ...current, revoking: true, revokeError: null });
    void revokeSharedArtifact(apiFetch, { organizationId: options.organizationId, userId: options.userId }, current.share.id, crypto.randomUUID(), controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.kind === "revoked") {
          publish(key, { kind: "revoked" });
          return;
        }
        if (rechecksSession(result.reason)) onSessionRecheck.current?.();
        publish(key, { ...current, revoking: false, revokeError: result.reason });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return;
        publish(key, { ...current, revoking: false, revokeError: "unknown" });
      });
  }, [key, options.enabled, options.organizationId, options.userId, onSessionRecheck, requests, publish, read]);

  return { state, refresh, revoke };
}
