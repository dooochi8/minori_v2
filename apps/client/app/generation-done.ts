import type { AiRunRecord } from "./ai-results/model.js";

export type GenerationSignal = "generating" | "waiting" | "succeeded" | "ended";

type GenerationDonePhase = "armed" | "done" | "dismissed";

export type GenerationDoneTracker = { readonly runId: string; readonly phase: GenerationDonePhase } | null;

const NEXT_PHASE: Readonly<Record<GenerationDonePhase, Readonly<Record<GenerationSignal, GenerationDonePhase>>>> = {
  armed: { generating: "armed", waiting: "armed", succeeded: "done", ended: "dismissed" },
  done: { generating: "dismissed", waiting: "done", succeeded: "done", ended: "dismissed" },
  dismissed: { generating: "dismissed", waiting: "dismissed", succeeded: "dismissed", ended: "dismissed" },
};

export function runGenerationSignal(run: AiRunRecord): GenerationSignal {
  if (run.status === "failed" || run.status === "cancelled") return "ended";
  if (run.status !== "succeeded") return "generating";
  if (run.result !== null) return "succeeded";
  return run.settlementStatus === "not_started" ? "waiting" : "ended";
}

function dismiss(tracker: GenerationDoneTracker): GenerationDoneTracker {
  return tracker === null || tracker.phase === "dismissed" ? tracker : { runId: tracker.runId, phase: "dismissed" };
}

function retarget(tracker: GenerationDoneTracker, signal: GenerationSignal, acceptedRunId: string | null): GenerationDoneTracker {
  if (tracker?.runId === acceptedRunId) return tracker;
  if (acceptedRunId === null || signal === "ended") return dismiss(tracker);
  return { runId: acceptedRunId, phase: "armed" };
}

export function advanceGenerationDone(tracker: GenerationDoneTracker, signal: GenerationSignal, acceptedRunId: string | null): GenerationDoneTracker {
  const target = retarget(tracker, signal, acceptedRunId);
  if (target === null) return null;
  const phase = NEXT_PHASE[target.phase][signal];
  return phase === target.phase ? target : { runId: target.runId, phase };
}

export function generationDoneShown(tracker: GenerationDoneTracker, signal: GenerationSignal): boolean {
  return tracker?.phase === "done" && signal === "succeeded";
}
