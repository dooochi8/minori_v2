import type { AiRunRecord } from "./ai-results/model.js";

export type GenerationSignal =
  | { readonly kind: "generating" }
  | { readonly kind: "waiting" }
  | { readonly kind: "succeeded"; readonly runId: string }
  | { readonly kind: "ended" };

export type GenerationDoneTracker =
  | { readonly kind: "idle" }
  | { readonly kind: "armed" }
  | { readonly kind: "done"; readonly runId: string };

export const GENERATION_DONE_IDLE: GenerationDoneTracker = { kind: "idle" };

const ARMED: GenerationDoneTracker = { kind: "armed" };
const GENERATING: GenerationSignal = { kind: "generating" };
const WAITING: GenerationSignal = { kind: "waiting" };
const ENDED: GenerationSignal = { kind: "ended" };

export function runGenerationSignal(run: AiRunRecord): GenerationSignal {
  if (run.status === "failed" || run.status === "cancelled") return ENDED;
  if (run.status !== "succeeded") return GENERATING;
  if (run.result !== null) return { kind: "succeeded", runId: run.runId };
  return run.settlementStatus === "not_started" ? WAITING : ENDED;
}

export function advanceGenerationDone(tracker: GenerationDoneTracker, signal: GenerationSignal): GenerationDoneTracker {
  switch (signal.kind) {
    case "generating":
      return tracker.kind === "armed" ? tracker : ARMED;
    case "waiting":
      return tracker;
    case "ended":
      return tracker.kind === "idle" ? tracker : GENERATION_DONE_IDLE;
    case "succeeded":
      if (tracker.kind === "armed") return { kind: "done", runId: signal.runId };
      if (tracker.kind === "done" && tracker.runId === signal.runId) return tracker;
      return tracker.kind === "idle" ? tracker : GENERATION_DONE_IDLE;
  }
}

export function generationDoneShown(tracker: GenerationDoneTracker, signal: GenerationSignal): boolean {
  return tracker.kind === "done" && signal.kind === "succeeded" && signal.runId === tracker.runId;
}

export const generationSignals = { generating: GENERATING, waiting: WAITING, ended: ENDED } as const;
