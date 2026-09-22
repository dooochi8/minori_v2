import type { AiRun, RunStatus } from "./run.js";

export type RunEventType =
  | "accepted"
  | "status"
  | "delta"
  | "artifact"
  | "completed"
  | "failed"
  | "cancelled";

export interface RunEvent {
  readonly runId: string;
  readonly sequence: number;
  readonly type: RunEventType;
  readonly status: RunStatus;
}

export interface RunObservation {
  readonly run: AiRun;
  readonly events: readonly RunEvent[];
  readonly nextCursor: number;
}

export function observeRunEvents(
  run: AiRun,
  events: readonly RunEvent[],
  afterSequence = 0,
): RunObservation {
  if (!Number.isSafeInteger(afterSequence) || afterSequence < 0) {
    throw new Error("afterSequence must be a non-negative safe integer");
  }

  const observed = events
    .filter((event) => event.runId === run.id && event.sequence > afterSequence)
    .sort((left, right) => left.sequence - right.sequence);

  return {
    run,
    events: observed,
    nextCursor: observed.at(-1)?.sequence ?? afterSequence,
  };
}
