import { useCallback, useRef } from "react";

import { useKeyedAbortScope } from "../platform/use-abort-scope.js";
import { useKeyedState } from "../platform/use-keyed-state.js";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import { useLatest } from "../platform/use-latest.js";
import type { TextSnapshot } from "../text-generation/client.js";

import {
  fetchSharedArtifact,
  fetchSharedArtifactPage,
  revokeSharedArtifact,
  type SharedArtifactError,
  type SharedArtifactPage,
  type SharedArtifactRevokeResult,
} from "./model";

export type SharedArtifactListState =
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "ready"; page: SharedArtifactPage; loadingMore: boolean; loadMoreError: SharedArtifactError | null }>
  | Readonly<{ kind: "error"; reason: SharedArtifactError }>;

export type SharedArtifactRevokeError = Extract<SharedArtifactRevokeResult, { kind: "error" }>["reason"];

export type SharedArtifactDetailState =
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "ready"; snapshot: TextSnapshot; revoking: boolean; revokeError: SharedArtifactRevokeError | null }>
  | Readonly<{ kind: "revoked" }>
  | Readonly<{ kind: "error"; reason: SharedArtifactError }>;

interface ListOptions {
  readonly enabled: boolean;
  readonly organizationId: string;
  readonly userId: string;
  readonly onUnauthorized?: () => void;
}

interface DetailOptions extends ListOptions {
  readonly shareId: string;
}

function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

export function useSharedArtifactList(options: ListOptions) {
  const key = JSON.stringify([options.enabled, options.organizationId, options.userId]);
  const { state, publish, read } = useKeyedState<SharedArtifactListState>(key, { kind: "loading" });
  const requests = useKeyedAbortScope(key);
  const onUnauthorized = useLatest(options.onUnauthorized);
  const loadingMoreRef = useRef(false);

  const load = useCallback((controller: AbortController) => {
    void fetchSharedArtifactPage(fetch, { organizationId: options.organizationId, userId: options.userId }, null, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.kind === "ready") {
          publish(key, { kind: "ready", page: result.value, loadingMore: false, loadMoreError: null });
          return;
        }
        if (result.reason === "unauthorized") onUnauthorized.current?.();
        publish(key, { kind: "error", reason: result.reason });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return;
        publish(key, { kind: "error", reason: "invalid" });
      });
  }, [key, options.organizationId, options.userId, onUnauthorized, publish]);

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
    if (!options.enabled || current?.kind !== "ready" || current.page.nextCursor === null || controller === null || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    publish(key, { ...current, loadingMore: true, loadMoreError: null });
    void fetchSharedArtifactPage(fetch, { organizationId: options.organizationId, userId: options.userId }, current.page.nextCursor, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.kind === "ready") {
          const existingIds = new Set(current.page.items.map((item) => item.id));
          publish(key, {
            kind: "ready",
            loadingMore: false,
            loadMoreError: null,
            page: { ...result.value, items: [...current.page.items, ...result.value.items.filter((item) => !existingIds.has(item.id))] },
          });
          return;
        }
        if (result.reason === "unauthorized") onUnauthorized.current?.();
        publish(key, { ...current, loadingMore: false, loadMoreError: result.reason });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return;
        publish(key, { ...current, loadingMore: false, loadMoreError: "invalid" });
      })
      .finally(() => {
        loadingMoreRef.current = false;
      });
  }, [key, options.enabled, options.organizationId, options.userId, onUnauthorized, requests, publish, read]);

  return { state, refresh, loadMore };
}

export function useSharedArtifactDetail(options: DetailOptions) {
  const key = JSON.stringify([options.enabled, options.shareId, options.organizationId, options.userId]);
  const { state, publish, read } = useKeyedState<SharedArtifactDetailState>(key, { kind: "loading" });
  const requests = useKeyedAbortScope(key);
  const onUnauthorized = useLatest(options.onUnauthorized);
  const revokingRef = useRef(false);

  const load = useCallback((controller: AbortController) => {
    void fetchSharedArtifact(fetch, { organizationId: options.organizationId, userId: options.userId }, options.shareId, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.kind === "ready") {
          publish(key, { kind: "ready", snapshot: result.value, revoking: false, revokeError: null });
          return;
        }
        if (result.reason === "unauthorized") onUnauthorized.current?.();
        publish(key, { kind: "error", reason: result.reason });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return;
        publish(key, { kind: "error", reason: "invalid" });
      });
  }, [key, options.organizationId, options.userId, options.shareId, onUnauthorized, publish]);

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
    if (!options.enabled || current?.kind !== "ready" || !current.snapshot.viewer_is_author || controller === null || revokingRef.current) return;
    revokingRef.current = true;
    publish(key, { ...current, revoking: true, revokeError: null });
    void revokeSharedArtifact(fetch, { organizationId: options.organizationId, userId: options.userId }, current.snapshot.id, crypto.randomUUID(), controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.kind === "revoked") {
          publish(key, { kind: "revoked" });
          return;
        }
        if (result.reason === "unauthorized") onUnauthorized.current?.();
        publish(key, { ...current, revoking: false, revokeError: result.reason });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isAbortError(error)) return;
        publish(key, { ...current, revoking: false, revokeError: "unknown" });
      })
      .finally(() => {
        revokingRef.current = false;
      });
  }, [key, options.enabled, options.organizationId, options.userId, onUnauthorized, requests, publish, read]);

  return { state, refresh, revoke };
}
