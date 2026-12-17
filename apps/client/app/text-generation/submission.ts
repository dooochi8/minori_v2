import type { TextFeatureId } from "@minori/contracts";

import type { TextInputKeepingRejection, TextSubmissionNotice, TextSubmissionResult } from "./hooks.js";

const INPUT_KEEPING_KINDS: ReadonlySet<string> = new Set<TextInputKeepingRejection["kind"]>(["quota_rejected", "suspended_rejected", "request_rejected"]);

export function textSubmissionKeptInput<F extends TextFeatureId>(value: TextSubmissionNotice | TextSubmissionResult<F> | undefined): value is TextInputKeepingRejection {
  return value !== undefined && INPUT_KEEPING_KINDS.has(value.kind);
}
