import type { AiAttempt, AiExecutionResult } from "./orchestrator.js";

export interface RunLogRecord {
  readonly event: "ai_run_finished";
  readonly runId: string;
  readonly parentRunId: string | null;
  readonly organizationId: string;
  readonly userId: string;
  readonly featureId: string;
  readonly status: AiExecutionResult["run"]["status"];
  readonly settlementStatus: AiExecutionResult["run"]["settlementStatus"];
  readonly attempts: readonly AttemptLogRecord[];
}

export interface AttemptLogRecord {
  readonly attemptNumber: AiAttempt["attemptNumber"];
  readonly providerId: string;
  readonly modelId: string;
  readonly resultKind: AiAttempt["resultKind"];
}

export function createRunLogRecord(result: AiExecutionResult): RunLogRecord {
  return {
    event: "ai_run_finished",
    runId: result.run.id,
    parentRunId: result.run.parentRunId,
    organizationId: result.run.organizationId,
    userId: result.run.userId,
    featureId: result.run.featureId,
    status: result.run.status,
    settlementStatus: result.run.settlementStatus,
    attempts: result.attempts.map((attempt) => ({
      attemptNumber: attempt.attemptNumber,
      providerId: attempt.providerId,
      modelId: attempt.modelId,
      resultKind: attempt.resultKind,
    })),
  };
}
