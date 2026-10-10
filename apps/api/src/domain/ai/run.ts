import type { RunOutcome } from "./outcome.js";

export const RUN_STATUSES = [
  "queued",
  "running",
  "streaming",
  "succeeded",
  "failed",
  "cancelled",
] as const;

export type RunStatus = (typeof RUN_STATUSES)[number];

export interface AiRun {
  readonly id: string;
  readonly parentRunId: string | null;
  readonly organizationId: string;
  readonly userId: string;
  readonly featureId: string;
  readonly status: RunStatus;
  readonly settlementStatus: "not_started" | "settled" | "reconciliation_pending";
  readonly resultReference: string | null;
  readonly outcome: RunOutcome | null;
}

export interface CreateRunInput {
  readonly id: string;
  readonly organizationId: string;
  readonly userId: string;
  readonly featureId: string;
}

export type ReconciliationResolution =
  | { readonly status: "succeeded"; readonly resultReference: string }
  | { readonly status: "failed" }
  | { readonly status: "cancelled" };

const TRANSITIONS: Readonly<Record<RunStatus, readonly RunStatus[]>> = {
  queued: ["running", "failed", "cancelled"],
  running: ["streaming", "succeeded", "failed", "cancelled"],
  streaming: ["succeeded", "failed", "cancelled"],
  succeeded: [],
  failed: [],
  cancelled: [],
};

function requireIdentifier(value: string, field: string): void {
  if (value.trim().length === 0) {
    throw new Error(`${field} must not be empty`);
  }
}

export function createRun(input: CreateRunInput): AiRun {
  requireIdentifier(input.id, "id");
  requireIdentifier(input.organizationId, "organizationId");
  requireIdentifier(input.userId, "userId");
  requireIdentifier(input.featureId, "featureId");

  return {
    id: input.id,
    parentRunId: null,
    organizationId: input.organizationId,
    userId: input.userId,
    featureId: input.featureId,
    status: "queued",
    settlementStatus: "not_started",
    resultReference: null,
    outcome: null,
  };
}

export function createRegeneration(parent: AiRun, id: string): AiRun {
  requireIdentifier(id, "id");
  if (id === parent.id) {
    throw new Error("a regeneration must use a new run id");
  }

  return {
    id,
    parentRunId: parent.id,
    organizationId: parent.organizationId,
    userId: parent.userId,
    featureId: parent.featureId,
    status: "queued",
    settlementStatus: "not_started",
    resultReference: null,
    outcome: null,
  };
}

export function transitionRun(run: AiRun, status: RunStatus): AiRun {
  if (status === run.status) {
    return run;
  }
  if (!TRANSITIONS[run.status].includes(status)) {
    throw new Error(`invalid AI run transition: ${run.status} -> ${status}`);
  }

  return { ...run, status };
}

export function cancelRun(run: AiRun): AiRun {
  return {
    ...transitionRun(run, "cancelled"),
    outcome: { kind: "cancelled", code: null },
  };
}

export function resolveRunReconciliation(
  run: AiRun,
  resolution: ReconciliationResolution,
): AiRun {
  if (run.settlementStatus !== "reconciliation_pending") {
    throw new Error("run is not pending reconciliation");
  }
  if (
    typeof resolution !== "object" ||
    resolution === null ||
    (resolution.status !== "succeeded" &&
      resolution.status !== "failed" &&
      resolution.status !== "cancelled")
  ) {
    throw new Error("invalid reconciliation resolution");
  }
  if (resolution.status === "succeeded") {
    requireIdentifier(resolution.resultReference, "resultReference");
    if (run.resultReference !== null && run.resultReference !== resolution.resultReference) {
      throw new Error("reconciliation result reference does not match the committed result");
    }
    if (run.status === "succeeded") {
      return {
        ...run,
        settlementStatus: "settled",
        resultReference: resolution.resultReference,
      };
    }
    if (run.status !== "running" && run.status !== "streaming") {
      throw new Error("a terminal run cannot be reconciled as succeeded");
    }
    return {
      ...transitionRun(run, "succeeded"),
      settlementStatus: "settled",
      resultReference: resolution.resultReference,
      outcome: { kind: "completed", code: null },
    };
  }
  if (resolution.status === "cancelled") {
    if (run.status !== "cancelled") {
      throw new Error("only a cancelled run can reconcile as cancelled");
    }
    return { ...run, settlementStatus: "settled" };
  }
  if (run.status === "succeeded" || run.status === "cancelled") {
    throw new Error("a completed run cannot be reconciled as failed");
  }
  return {
    ...(run.status === "failed" ? run : transitionRun(run, "failed")),
    settlementStatus: "settled",
  };
}
