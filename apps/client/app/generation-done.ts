import type { AiRunRecord } from "./ai-results/model.js";

export type GenerationSignal =
  | { readonly kind: "generating" }
  | { readonly kind: "waiting" }
  | { readonly kind: "succeeded"; readonly runId: string }
  | { readonly kind: "ended" };

export type GenerationDoneTracker =
  | { readonly kind: "idle" }
  | { readonly kind: "armed"; readonly runId: string }
  | { readonly kind: "done"; readonly runId: string }
  | { readonly kind: "spent"; readonly runId: string };

export const GENERATION_DONE_IDLE: GenerationDoneTracker = { kind: "idle" };
export const GENERATING: GenerationSignal = { kind: "generating" };
export const WAITING: GenerationSignal = { kind: "waiting" };
export const ENDED: GenerationSignal = { kind: "ended" };

export function runGenerationSignal(run: AiRunRecord): GenerationSignal {
  if (run.status === "failed" || run.status === "cancelled") return ENDED;
  if (run.status !== "succeeded") return GENERATING;
  if (run.result !== null) return { kind: "succeeded", runId: run.runId };
  return run.settlementStatus === "not_started" ? WAITING : ENDED;
}

function spend(tracker: GenerationDoneTracker): GenerationDoneTracker {
  return tracker.kind === "armed" || tracker.kind === "done" ? { kind: "spent", runId: tracker.runId } : tracker;
}

function follow(tracker: GenerationDoneTracker, acceptedRunId: string | null, signal: GenerationSignal): GenerationDoneTracker {
  const current = tracker.kind !== "idle" && tracker.runId !== acceptedRunId ? spend(tracker) : tracker;
  if (acceptedRunId === null || signal.kind === "ended") return current;
  return current.kind === "idle" || current.runId !== acceptedRunId ? { kind: "armed", runId: acceptedRunId } : current;
}

export function advanceGenerationDone(tracker: GenerationDoneTracker, signal: GenerationSignal, acceptedRunId: string | null): GenerationDoneTracker {
  const current = follow(tracker, acceptedRunId, signal);
  switch (signal.kind) {
    case "generating":
      return current.kind === "done" ? spend(current) : current;
    case "ended":
      return spend(current);
    case "succeeded":
      return current.kind === "armed" && current.runId === signal.runId ? { kind: "done", runId: signal.runId } : current;
    case "waiting":
      return current;
  }
}

export function sameGenerationDoneTracker(left: GenerationDoneTracker, right: GenerationDoneTracker): boolean {
  return left.kind === right.kind && (left.kind === "idle" || (right.kind !== "idle" && left.runId === right.runId));
}

export function generationDoneShown(tracker: GenerationDoneTracker, signal: GenerationSignal): boolean {
  return tracker.kind === "done" && signal.kind === "succeeded" && signal.runId === tracker.runId;
}
