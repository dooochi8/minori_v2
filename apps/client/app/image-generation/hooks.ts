import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { useAiRunDetail } from "../ai-results/hooks";
import { fetchImageAvailability, imageGenerationAction, isTerminalImageRun, submitImageRun,
  type ImageAvailability, type ImageFeatureId, type ImageGenerationInput, type ImageGenerationState } from "./model";

export function useImageGeneration(options: {
  readonly featureId: ImageFeatureId;
  readonly organizationId: string;
  readonly userId: string;
  readonly onUnauthorized?: () => void;
}) {
  const [params, setParams] = useSearchParams();
  const runId = params.get("runId");
  const matchesRunGarden = params.get("organizationId") === options.organizationId;
  const scope = JSON.stringify([options.featureId, options.organizationId, options.userId]);
  const currentScopeRef = useRef(scope);
  currentScopeRef.current = scope;
  const [availabilityRecord, setAvailability] = useState({ scope, value: "loading" as ImageAvailability });
  const availability = availabilityRecord.scope === scope ? availabilityRecord.value : "loading";
  const [submission, setSubmission] = useState<{ scope: string; state: ImageGenerationState }>({ scope, state: { kind: "idle" } });
  const [availabilityAttempt, setAvailabilityAttempt] = useState(0);
  const gateRef = useRef(false);
  const keyRef = useRef<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const detail = useAiRunDetail({ enabled: Boolean(runId && matchesRunGarden && options.organizationId && options.userId),
    runId: runId ?? "", organizationId: options.organizationId, userId: options.userId,
    ...(options.onUnauthorized ? { onUnauthorized: options.onUnauthorized } : {}) });
  const detailScopeRef = useRef(scope);

  useEffect(() => {
    const controller = new AbortController();
    setAvailability({ scope, value: "loading" });
    if (options.organizationId && options.userId) {
      void fetchImageAvailability(fetch, options.featureId, controller.signal).then((value) => {
        if (controller.signal.aborted || currentScopeRef.current !== scope) return;
        if (value === "unauthorized") options.onUnauthorized?.();
        setAvailability({ scope, value: value === "unauthorized" ? "error" : value });
      }).catch(() => {});
    }
    return () => controller.abort();
  }, [scope, options.featureId, options.organizationId, options.userId, options.onUnauthorized, availabilityAttempt]);

  useEffect(() => {
    detailScopeRef.current = scope;
    gateRef.current = false;
    keyRef.current = null;
    setSubmission({ scope, state: { kind: "idle" } });
    return () => controllerRef.current?.abort();
  }, [scope]);

  const submitted = submission.scope === scope ? submission.state : { kind: "idle" } as const;
  let state: ImageGenerationState = submitted;
  if (submitted.kind === "idle" && runId) {
    if (!matchesRunGarden) state = { kind: "unknown", runId };
    else if (detailScopeRef.current !== scope || detail.state.kind === "loading") state = { kind: "loading", runId };
    else if (detail.state.kind === "ready" && detail.state.run.runId === runId &&
      detail.state.run.organizationId === options.organizationId && detail.state.run.userId === options.userId &&
      detail.state.run.featureId === options.featureId) {
      state = { kind: "ready", run: detail.state.run, observing: detail.state.observing };
    } else if (detail.state.kind === "ready" && detail.state.run.runId !== runId) state = { kind: "loading", runId };
    else state = { kind: "unknown", runId };
  }
  const action = imageGenerationAction(state, runId);
  const stateRef = useRef(state);
  stateRef.current = state;
  const busy = state.kind === "submitting" || state.kind === "loading" ||
    (state.kind === "ready" && !isTerminalImageRun(state.run));

  useEffect(() => {
    if (submitted.kind === "loading" && runId === submitted.runId &&
        ((detail.state.kind === "ready" && detail.state.run.runId === submitted.runId) || detail.state.kind === "error")) {
      setSubmission({ scope, state: { kind: "idle" } });
    }
    if (state.kind === "ready" && isTerminalImageRun(state.run)) gateRef.current = false;
  }, [state, submitted, runId, detail.state, scope]);

  const send = useCallback(async (input: ImageGenerationInput, regenerate: boolean) => {
    const current = stateRef.current;
    const currentAction = imageGenerationAction(current, runId);
    if (availability !== "available" || !options.organizationId || !options.userId || gateRef.current ||
        currentAction !== (regenerate ? "regenerate" : "submit")) return;
    const parentRunId = regenerate && current.kind === "ready" ? current.run.runId : undefined;
    gateRef.current = true;
    keyRef.current = crypto.randomUUID();
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setSubmission({ scope, state: { kind: "submitting" } });
    const result = await submitImageRun({ request: fetch, featureId: options.featureId, organizationId: options.organizationId,
      input, idempotencyKey: keyRef.current, signal: controller.signal, ...(parentRunId ? { parentRunId } : {}) });
    if (controller.signal.aborted || currentScopeRef.current !== scope) return;
    if (result.kind === "accepted") {
      setParams((previous) => { const next = new URLSearchParams(previous); next.set("runId", result.runId); next.set("organizationId", options.organizationId); return next; }, { replace: true });
      setSubmission({ scope, state: { kind: "loading", runId: result.runId } });
    } else if (result.kind === "unknown") setSubmission({ scope, state: { kind: "unknown", runId: null } });
    else {
      gateRef.current = false;
      if (result.kind === "unauthorized") options.onUnauthorized?.();
      setSubmission({ scope, state: { kind: "failed", message: result.kind === "rejected" ? result.message : "Sessionの有効期限が切れました。ログインし直してください。" } });
    }
  }, [availability, options.organizationId, options.userId, options.featureId, options.onUnauthorized, runId, scope, setParams]);

  return { runId, availability, state, busy, action,
    submit: (input: ImageGenerationInput) => send(input, false),
    regenerate: (input: ImageGenerationInput) => send(input, true),
    refresh: () => { if (runId && !(submitted.kind === "unknown" && submitted.runId === null)) { setSubmission({ scope, state: { kind: "idle" } }); detail.refresh(); } },
    refreshAvailability: () => setAvailabilityAttempt((attempt) => attempt + 1),
  };
}
