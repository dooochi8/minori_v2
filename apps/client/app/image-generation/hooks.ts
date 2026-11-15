import { useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { useAiRunDetail } from "../ai-results/hooks";
import { useKeyedAbortScope } from "../platform/use-abort-scope.js";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import { useLatest } from "../platform/use-latest.js";
import { fetchImageAvailability, imageGenerationAction, isTerminalImageRun, submitImageRun,
  type ImageAvailability, type ImageFeatureId, type ImageGenerationInput, type ImageGenerationState } from "./model";

interface SubmissionGate {
  readonly scope: string;
  readonly settledRunId: string | null;
}

function gateIsOpen(gate: SubmissionGate | null, scope: string, state: ImageGenerationState): boolean {
  if (gate === null || gate.scope !== scope) return true;
  return state.kind === "ready" && isTerminalImageRun(state.run) && state.run.runId !== gate.settledRunId;
}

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
  const onUnauthorized = useLatest(options.onUnauthorized);
  const [availabilityAttempt, setAvailabilityAttempt] = useState(0);
  const availabilityKey = JSON.stringify([scope, availabilityAttempt]);
  const [availabilityRecord, setAvailability] = useState<{ key: string; value: ImageAvailability } | null>(null);
  const availability = availabilityRecord?.key === availabilityKey ? availabilityRecord.value : "loading";
  const [submission, setSubmission] = useState<{ scope: string; state: ImageGenerationState }>({ scope, state: { kind: "idle" } });
  const [trackedScope, setTrackedScope] = useState(scope);
  if (trackedScope !== scope) {
    setTrackedScope(scope);
    setSubmission({ scope, state: { kind: "idle" } });
  }
  const gateRef = useRef<SubmissionGate | null>(null);
  const submissions = useKeyedAbortScope(scope);
  const detail = useAiRunDetail({ enabled: Boolean(runId && matchesRunGarden && options.organizationId && options.userId),
    runId: runId ?? "", organizationId: options.organizationId, userId: options.userId,
    ...(options.onUnauthorized ? { onUnauthorized: options.onUnauthorized } : {}) });

  useKeyedSubscription(availabilityKey, (signal) => {
    if (!options.organizationId || !options.userId) return;
    void fetchImageAvailability(fetch, options.featureId, signal).then((value) => {
      if (signal.aborted) return;
      if (value === "unauthorized") onUnauthorized.current?.();
      setAvailability({ key: availabilityKey, value: value === "unauthorized" ? "error" : value });
    }).catch(() => {});
  });

  const stored = submission.scope === scope ? submission.state : { kind: "idle" } as const;
  const settledByDetail = stored.kind === "loading" && runId === stored.runId &&
    ((detail.state.kind === "ready" && detail.state.run.runId === stored.runId) || detail.state.kind === "error");
  if (settledByDetail) setSubmission({ scope, state: { kind: "idle" } });
  const submitted: ImageGenerationState = settledByDetail ? { kind: "idle" } : stored;
  let state: ImageGenerationState = submitted;
  if (submitted.kind === "idle" && runId) {
    if (!matchesRunGarden) state = { kind: "unknown", runId };
    else if (detail.state.kind === "loading") state = { kind: "loading", runId };
    else if (detail.state.kind === "ready" && detail.state.run.runId === runId &&
      detail.state.run.organizationId === options.organizationId && detail.state.run.userId === options.userId &&
      detail.state.run.featureId === options.featureId) {
      state = { kind: "ready", run: detail.state.run, observing: detail.state.observing };
    } else if (detail.state.kind === "ready" && detail.state.run.runId !== runId) state = { kind: "loading", runId };
    else state = { kind: "unknown", runId };
  }
  const action = imageGenerationAction(state, runId);
  const stateRef = useLatest(state);
  const busy = state.kind === "submitting" || state.kind === "loading" ||
    (state.kind === "ready" && !isTerminalImageRun(state.run));

  async function send(input: ImageGenerationInput, regenerate: boolean) {
    const current = stateRef.current;
    const currentAction = imageGenerationAction(current, runId);
    if (availability !== "available" || !options.organizationId || !options.userId || !gateIsOpen(gateRef.current, scope, current) ||
        currentAction !== (regenerate ? "regenerate" : "submit")) return;
    const parentRunId = regenerate && current.kind === "ready" ? current.run.runId : undefined;
    gateRef.current = { scope, settledRunId: current.kind === "ready" ? current.run.runId : null };
    const controller = submissions.renew();
    setSubmission({ scope, state: { kind: "submitting" } });
    const result = await submitImageRun({ request: fetch, featureId: options.featureId, organizationId: options.organizationId,
      input, idempotencyKey: crypto.randomUUID(), signal: controller.signal, ...(parentRunId ? { parentRunId } : {}) });
    if (controller.signal.aborted) return;
    if (result.kind === "accepted") {
      setParams((previous) => { const next = new URLSearchParams(previous); next.set("runId", result.runId); next.set("organizationId", options.organizationId); return next; }, { replace: true });
      setSubmission({ scope, state: { kind: "loading", runId: result.runId } });
    } else if (result.kind === "unknown") setSubmission({ scope, state: { kind: "unknown", runId: null } });
    else {
      gateRef.current = null;
      if (result.kind === "unauthorized") onUnauthorized.current?.();
      setSubmission({ scope, state: { kind: "failed", message: result.kind === "rejected" ? result.message : "Sessionの有効期限が切れました。ログインし直してください。" } });
    }
  }

  return { runId, availability, state, busy, action,
    submit: (input: ImageGenerationInput) => send(input, false),
    regenerate: (input: ImageGenerationInput) => send(input, true),
    refresh: () => { if (runId && !(submitted.kind === "unknown" && submitted.runId === null)) { setSubmission({ scope, state: { kind: "idle" } }); detail.refresh(); } },
    refreshAvailability: () => setAvailabilityAttempt((attempt) => attempt + 1),
  };
}
