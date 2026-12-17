import type { TextInputKeepingRejection, TextSubmissionNotice, TextSubmissionResult } from "./hooks.js";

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
