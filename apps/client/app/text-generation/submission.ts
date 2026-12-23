import { ENDED, GENERATING, runGenerationSignal, WAITING, type GenerationSignal } from "../generation-done.js";
import type { TextInputKeepingRejection, TextRunState, TextSubmissionNotice, TextSubmissionResult } from "./hooks.js";

type TextSubmissionOutcome = TextSubmissionNotice | TextSubmissionResult;

const keepsInput = {
  submitting: false,
  accepted: false,
  acceptance_unknown: false,
  rejected: false,
  superseded: false,
  quota_rejected: true,
  suspended_rejected: true,
  request_rejected: true,
} as const satisfies Record<TextSubmissionOutcome["kind"], boolean>;

export function textSubmissionKeptInput(value: TextSubmissionOutcome | undefined): value is TextInputKeepingRejection {
  return value !== undefined && keepsInput[value.kind];
}

export function textRunGenerating(state: TextRunState): boolean {
  if (state.kind === "submitting") return true;
  if (state.kind !== "ready") return false;
  return state.submission?.kind === "submitting" || !["succeeded", "failed", "cancelled"].includes(state.run.status);
}

export function textGenerationSignal(state: TextRunState): GenerationSignal {
  if (textRunGenerating(state)) return GENERATING;
  switch (state.kind) {
    case "ready":
      return state.submission === undefined ? runGenerationSignal(state.run) : ENDED;
    case "loading":
    case "observation_failed":
    case "acceptance_unknown":
      return WAITING;
    case "submitting":
      return GENERATING;
    case "idle":
    case "error":
      return ENDED;
  }
}
