import { useRef, useState } from "react";
import { useAiRunDetail } from "../ai-results/hooks";
import { useExternalAiConsentStanding } from "../consent/external-ai-standing.js";
import { useKeyedAbortScope } from "../platform/use-abort-scope.js";
import { useFeatureAvailability } from "../feature-availability-hooks.js";
import type { GardenImageStop } from "../garden-model.js";
import { useLatest } from "../platform/use-latest.js";
import { useGenerationDone } from "../generation-done-hooks.js";
import { apiFetch } from "../platform/api-fetch.js";
import { usePageParams } from "../platform/use-page-params.js";
import { imageAvailability, imageGenerationAction, imageGenerationSignal, imageRunBusy, imageRunGenerating, imageRunSubmittedHere, isTerminalImageRun, openedRunState, submitImageRun,
  type ImageFeatureId, type ImageGenerationInput, type ImageGenerationState } from "./model";

interface AcceptedImageRun {
  readonly scope: string;
  readonly runId: string;
}

interface SubmissionGate {
  readonly scope: string;
  readonly settledRunId: string | null;
}

function settledRunIdOf(state: ImageGenerationState): string | null {
  if (state.kind === "unreadable") return state.runId;
  return state.kind === "ready" && isTerminalImageRun(state.run) ? state.run.runId : null;
}

function gateIsOpen(gate: SubmissionGate | null, scope: string, state: ImageGenerationState): boolean {
  if (gate === null || gate.scope !== scope) return true;
  const settled = settledRunIdOf(state);
  return settled !== null && settled !== gate.settledRunId;
}

function acceptedHere(accepted: AcceptedImageRun | null, scope: string, runId: string | null, matchesRunGarden: boolean): string | null {
  return accepted !== null && accepted.scope === scope && accepted.runId === runId && matchesRunGarden ? runId : null;
}

export function useImageGeneration(options: {
  readonly featureId: ImageFeatureId;
  readonly organizationId: string;
  readonly userId: string;
  readonly gardenStop: GardenImageStop | null;
  readonly onGardenStopped: () => void;
  readonly onUnauthorized?: () => void;
}) {
  const [params, setParams] = usePageParams();
  const runId = params.get("runId");
  const matchesRunGarden = params.get("organizationId") === options.organizationId;
  const scope = JSON.stringify([options.featureId, options.organizationId, options.userId]);
  const onUnauthorized = useLatest(options.onUnauthorized);
  const onGardenStopped = useLatest(options.onGardenStopped);
  const features = useFeatureAvailability({
    enabled: Boolean(options.organizationId && options.userId),
    identityKey: options.userId,
    onUnauthorized: () => onUnauthorized.current?.(),
    onConsentRequired: null,
  });
  const externalAiConsent = useExternalAiConsentStanding();
  const availability = imageAvailability({ features: features.state, retrying: features.retrying, featureId: options.featureId, gardenStop: options.gardenStop, externalAiConsent });
  const [submission, setSubmission] = useState<{ scope: string; state: ImageGenerationState }>({ scope, state: { kind: "idle" } });
  const [trackedScope, setTrackedScope] = useState(scope);
  if (trackedScope !== scope) {
    setTrackedScope(scope);
    setSubmission({ scope, state: { kind: "idle" } });
  }
  const [trackedStop, setTrackedStop] = useState(options.gardenStop);
  if (trackedStop !== options.gardenStop) {
    setTrackedStop(options.gardenStop);
    if (options.gardenStop === null && submission.state.kind === "failed" && submission.state.refusal.kind === "garden_stopped") setSubmission({ scope, state: { kind: "idle" } });
  }
  const [accepted, setAccepted] = useState<AcceptedImageRun | null>(null);
  const gateRef = useRef<SubmissionGate | null>(null);
  const submissions = useKeyedAbortScope(scope);
  const detail = useAiRunDetail({ enabled: Boolean(runId && matchesRunGarden && options.organizationId && options.userId),
    runId: runId ?? "", organizationId: options.organizationId, userId: options.userId,
    ...(options.onUnauthorized ? { onUnauthorized: options.onUnauthorized } : {}) });

  const stored = submission.scope === scope ? submission.state : { kind: "idle" } as const;
  const settledByDetail = stored.kind === "loading" && runId === stored.runId &&
    ((detail.state.kind === "ready" && detail.state.run.runId === stored.runId) || detail.state.kind === "error");
  if (settledByDetail) setSubmission({ scope, state: { kind: "idle" } });
  const submitted: ImageGenerationState = settledByDetail ? { kind: "idle" } : stored;
  const opened = runId ? openedRunState(detail.state, { runId, matchesRunGarden, featureId: options.featureId }) : null;
  const state = submitted.kind === "idle" && opened !== null ? opened : submitted;
  const sourceRunId = opened?.kind === "unreadable" ? null : runId;
  const action = imageGenerationAction(state, sourceRunId);
  const stateRef = useLatest(state);
  const generating = imageRunGenerating(state);
  const busy = imageRunBusy(state);
  const runSucceededHere = useGenerationDone(imageGenerationSignal(state), acceptedHere(accepted, scope, runId, matchesRunGarden));

  async function send(input: ImageGenerationInput, regenerate: boolean) {
    const current = stateRef.current;
    const currentAction = imageGenerationAction(current, sourceRunId);
    if (availability !== "available" || !options.organizationId || !options.userId || !gateIsOpen(gateRef.current, scope, current) ||
        currentAction !== (regenerate ? "regenerate" : "submit")) return;
    const parentRunId = regenerate && current.kind === "ready" ? current.run.runId : undefined;
    gateRef.current = { scope, settledRunId: settledRunIdOf(current) };
    const controller = submissions.renew();
    setSubmission({ scope, state: { kind: "submitting" } });
    const result = await submitImageRun({ request: apiFetch, featureId: options.featureId, organizationId: options.organizationId,
      input, idempotencyKey: crypto.randomUUID(), signal: controller.signal, ...(parentRunId ? { parentRunId } : {}) });
    if (controller.signal.aborted) return;
    if (result.kind === "accepted") {
      setAccepted({ scope, runId: result.runId });
      setParams((previous) => { const next = new URLSearchParams(previous); next.set("runId", result.runId); next.set("organizationId", options.organizationId); return next; }, { scroll: "keep", replace: true });
      setSubmission({ scope, state: { kind: "loading", runId: result.runId, justAccepted: true } });
    } else if (result.kind === "unknown") setSubmission({ scope, state: { kind: "unknown", runId: null } });
    else {
      gateRef.current = null;
      if (result.kind === "unauthorized") onUnauthorized.current?.();
      if (result.kind === "garden_stopped") onGardenStopped.current();
      setSubmission({ scope, state: { kind: "failed", refusal: result } });
    }
  }

  return { sourceRunId, availability, state, busy, generating, submittedHere: imageRunSubmittedHere(state), runSucceededHere, action,
    submit: (input: ImageGenerationInput) => send(input, false),
    regenerate: (input: ImageGenerationInput) => send(input, true),
    refresh: () => { if (runId && !(submitted.kind === "unknown" && submitted.runId === null)) { setSubmission({ scope, state: { kind: "idle" } }); detail.refresh(); } },
    refreshAvailability: features.refresh,
  };
}
