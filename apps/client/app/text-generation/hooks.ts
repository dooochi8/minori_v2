import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { selectGarden, type GardenState } from "../garden-model.js";
import type { TextFeatureId } from "@minori/contracts";
import type { AiRunRecord } from "../ai-results/model.js";
import { createTextClient, TextClientError, type TextScope } from "./client.js";

export type TextRunState =
  | { readonly kind: "idle" }
  | { readonly kind: "loading" | "submitting" }
  | { readonly kind: "ready"; readonly run: AiRunRecord }
  | { readonly kind: "error"; readonly reason: string }
  | { readonly kind: "acceptance_unknown" };
export function selectTextRunGarden(state: GardenState, params: URLSearchParams): GardenState {
  const id = params.get("organizationId");
  return params.get("runId") && id ? selectGarden(state, id) : state;
}
export function useTextGeneration<F extends TextFeatureId>(options: TextScope<F> & { readonly onUnauthorized?: () => void }) {
  const [params, setParams] = useSearchParams();
  const runId = params.get("runId");
  const scope = JSON.stringify([options.featureId, options.organizationId, options.userId, runId]);
  const current = useRef(scope); current.current = scope;
  const client = useMemo(() => createTextClient(options), [options.featureId, options.organizationId, options.userId]);
  const [record, setRecord] = useState<{ scope: string; value: TextRunState }>({ scope, value: { kind: "idle" } });
  const [availability, setAvailability] = useState({ scope, available: false });
  const sending = useRef(false);
  const request = useRef<AbortController | null>(null);
  const pendingKey = useRef<string | null>(null);
  const receiptKey = JSON.stringify(["text-pending", options.featureId, options.organizationId, options.userId]);
  const unauthorized = useRef(options.onUnauthorized); unauthorized.current = options.onUnauthorized;
  const state = record.scope === scope ? record.value : { kind: "loading" } as const;

  useEffect(() => {
    const controller = new AbortController();
    sending.current = false; pendingKey.current = null;
    try { pendingKey.current = sessionStorage.getItem(receiptKey); } catch { pendingKey.current = "storage-unavailable"; }
    if (pendingKey.current) sending.current = true;
    request.current?.abort();
    const apply = (value: TextRunState) => { if (current.current === scope && !controller.signal.aborted) setRecord({ scope, value }); };
    setAvailability({ scope, available: false });
    void client.available(controller.signal).then((available) => {
      if (current.current === scope && !controller.signal.aborted) setAvailability({ scope, available });
    }).catch((error: unknown) => { if (error instanceof TextClientError && error.code === "unauthorized" && current.current === scope && !controller.signal.aborted) unauthorized.current?.(); });
    if (pendingKey.current) apply({ kind: "acceptance_unknown" });
    else if (!runId) apply({ kind: "idle" });
    else if (params.get("organizationId") !== options.organizationId) apply({ kind: "error", reason: "園と実行結果が一致しません。" });
    else {
      apply({ kind: "loading" });
      const load = async () => {
        try {
          const run = await client.run(runId, controller.signal);
          apply({ kind: "ready", run });
          if (current.current === scope && !controller.signal.aborted && !["succeeded", "failed", "cancelled"].includes(run.status) && run.settlementStatus !== "reconciliation_pending") timer = setTimeout(() => { void load(); }, 500);
        } catch (error) {
          if (controller.signal.aborted || current.current !== scope) return;
          if (error instanceof TextClientError && error.code === "unauthorized") unauthorized.current?.();
          apply({ kind: "error", reason: error instanceof TextClientError ? error.code : "unavailable" });
        }
      };
      void load();
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    return () => { controller.abort(); clearTimeout(timer); request.current?.abort(); };
  }, [scope, client, runId, options.organizationId, params, receiptKey]);

  const send = useCallback(async (input: Readonly<Record<string, unknown>>, regenerate = false) => {
    if (sending.current || availability.scope !== scope || !availability.available) return;
    const run = state.kind === "ready" ? state.run : null;
    if (regenerate && (run === null || !["succeeded", "failed", "cancelled"].includes(run.status) || run.outcome === null)) return;
    if (!regenerate && runId !== null) return;
    sending.current = true;
    const controller = new AbortController(); request.current = controller;
    const key = pendingKey.current ?? crypto.randomUUID(); pendingKey.current = key;
    try { sessionStorage.setItem(receiptKey, key); } catch {
      setRecord({ scope, value: { kind: "error", reason: "受付状態を端末に保存できません。" } });
      sending.current = false; return;
    }
    setRecord({ scope, value: { kind: "submitting" } });
    try {
      const id = await client.submit(input, key, regenerate ? run!.runId : undefined, controller.signal);
      if (current.current !== scope || controller.signal.aborted) return;
      pendingKey.current = null;
      sessionStorage.removeItem(receiptKey);
      setParams((previous) => { const next = new URLSearchParams(previous); next.set("runId", id); next.set("organizationId", options.organizationId); return next; });
    } catch (error) {
      if (current.current !== scope || controller.signal.aborted) return;
      if (error instanceof TextClientError && error.code === "unauthorized") unauthorized.current?.();
      const unknown = error instanceof TextClientError && (error.code === "unknown" || error.mutationMayHaveCommitted);
      setRecord({ scope, value: unknown ? { kind: "acceptance_unknown" } : { kind: "error", reason: error instanceof TextClientError ? error.code : "unavailable" } });
      if (!unknown) { pendingKey.current = null; sending.current = false; sessionStorage.removeItem(receiptKey); }
    }
  }, [availability, scope, state, runId, client, options.organizationId, setParams, receiptKey]);
  return { client, state, runId, available: availability.scope === scope && availability.available,
    busy: state.kind === "acceptance_unknown" || state.kind === "loading" || state.kind === "submitting" || (state.kind === "ready" && !["succeeded", "failed", "cancelled"].includes(state.run.status)),
    submit: (input: Readonly<Record<string, unknown>>) => send(input), regenerate: (input: Readonly<Record<string, unknown>>) => send(input, true) };
}
