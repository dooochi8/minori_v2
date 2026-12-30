import { runGenerationSignal, type GenerationSignal } from "../generation-done.js";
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

export function textRunSubmittedHere(state: TextRunState): boolean {
  if (state.kind === "loading") return state.justAccepted;
  return state.kind === "submitting" || (state.kind === "ready" && state.submission?.kind === "submitting");
}

export function textRunGenerating(state: TextRunState): boolean {
  return textRunSubmittedHere(state) || (state.kind === "ready" && !["succeeded", "failed", "cancelled"].includes(state.run.status));
}

export function textGenerationSignal(state: TextRunState): GenerationSignal {
  switch (state.kind) {
    case "submitting":
      return "generating";
    case "ready":
      if (textRunGenerating(state)) return "generating";
      return state.submission === undefined ? runGenerationSignal(state.run) : "ended";
    case "loading":
    case "observation_failed":
    case "acceptance_unknown":
      return "waiting";
    case "idle":
    case "error":
      return "ended";
  }
}
