import type { RunEvent, RunEventType } from "./events.js";
import {
  missingCapabilities,
  type ProviderAdapter,
  type ProviderCapability,
  type ProviderResult,
} from "./provider.js";
import { transitionRun, type AiRun, type RunStatus } from "./run.js";

export interface AiAttempt {
  readonly attemptNumber: 1 | 2;
  readonly providerId: string;
  readonly modelId: string;
  readonly resultKind: ProviderResult["kind"];
  readonly providerRequestId: string | null;
}

export interface ResultCommit {
  readonly committed: boolean;
  readonly resultReference?: string;
}

export interface ExecuteAiRunInput {
  readonly run: AiRun;
  readonly input: string;
  readonly preconditions: {
    readonly durableAcceptanceConfirmed: boolean;
    readonly primaryBudgetReserved: boolean;
  };
  readonly primary: ProviderAdapter;
  readonly fallback?: ProviderAdapter;
  readonly requiredCapabilities: ReadonlySet<ProviderCapability>;
  readonly limits: {
    readonly maxAttempts: 1 | 2;
    readonly maxOutputTokens: number;
  };
  readonly authorizeFallback: () => Promise<boolean>;
  readonly commitResult: (output: string) => Promise<ResultCommit>;
}

export interface AiExecutionResult {
  readonly run: AiRun;
  readonly attempts: readonly AiAttempt[];
  readonly events: readonly RunEvent[];
  readonly output: string | null;
  readonly failureCode: string | null;
}

function providerRequestId(result: ProviderResult): string | null {
  return result.providerRequestId ?? null;
}

function safeProviderCode(code: string, fallback: string): string {
  return /^[a-z0-9][a-z0-9_.-]{0,63}$/u.test(code) ? code : fallback;
}

function createEvent(
  runId: string,
  sequence: number,
  type: RunEventType,
  status: RunStatus,
): RunEvent {
  return { runId, sequence, type, status };
}

function failedResult(
  run: AiRun,
  attempts: readonly AiAttempt[],
  events: readonly RunEvent[],
  failureCode: string,
  settlementStatus: AiRun["settlementStatus"] = "settled",
): AiExecutionResult {
  const failed = {
    ...transitionRun(run, "failed"),
    settlementStatus,
  };
  return {
    run: failed,
    attempts,
    events: [...events, createEvent(run.id, events.length + 1, "failed", "failed")],
    output: null,
    failureCode,
  };
}

export async function executeAiRun(input: ExecuteAiRunInput): Promise<AiExecutionResult> {
  if (input.run.status !== "queued") {
    throw new Error("only a queued run can be executed");
  }
  if (
    !input.preconditions.durableAcceptanceConfirmed ||
    !input.preconditions.primaryBudgetReserved
  ) {
    throw new Error("AI run execution preconditions are not confirmed");
  }
  if (!Number.isSafeInteger(input.limits.maxOutputTokens) || input.limits.maxOutputTokens <= 0) {
    throw new Error("maxOutputTokens must be a positive safe integer");
  }

  let run = transitionRun(input.run, "running");
  const events: RunEvent[] = [
    createEvent(run.id, 1, "accepted", "queued"),
    createEvent(run.id, 2, "status", "running"),
  ];
  const attempts: AiAttempt[] = [];
  const providers = [input.primary, input.fallback] as const;

  for (let index = 0; index < providers.length; index += 1) {
    const provider = providers[index];
    if (provider === undefined) {
      break;
    }
    const attemptNumber = (index + 1) as 1 | 2;
    const missing = missingCapabilities(provider, input.requiredCapabilities);
    if (missing.length > 0) {
      return failedResult(
        run,
        attempts,
        events,
        `unsupported_capability:${missing.join(",")}`,
      );
    }

    let result: ProviderResult;
    try {
      result = await provider.execute({
        runId: run.id,
        attemptNumber,
        input: input.input,
        maxOutputTokens: input.limits.maxOutputTokens,
      });
    } catch {
      result = {
        kind: "acceptance_unknown",
        errorCode: "provider_execution_state_unknown",
      };
    }
    if (result.kind === "succeeded" && result.output.trim().length === 0) {
      result = {
        kind: "repairable_failure",
        reason: "empty_output",
        ...(result.providerRequestId === undefined
          ? {}
          : { providerRequestId: result.providerRequestId }),
      };
    }

    attempts.push({
      attemptNumber,
      providerId: provider.id,
      modelId: provider.modelId,
      resultKind: result.kind,
      providerRequestId: providerRequestId(result),
    });

    if (result.kind === "succeeded") {
      if (result.delivery === "streamed") {
        run = transitionRun(run, "streaming");
        events.push(createEvent(run.id, events.length + 1, "status", "streaming"));
      }
      let commit: ResultCommit;
      try {
        commit = await input.commitResult(result.output);
      } catch {
        return failedResult(run, attempts, events, "result_commit_state_unknown");
      }
      const resultReference = commit.resultReference;
      if (!commit.committed || resultReference === undefined || resultReference.trim().length === 0) {
        return failedResult(run, attempts, events, "result_not_committed");
      }

      const succeeded = {
        ...transitionRun(run, "succeeded"),
        settlementStatus: "settled" as const,
        resultReference,
      };
      return {
        run: succeeded,
        attempts,
        events: [
          ...events,
          createEvent(run.id, events.length + 1, "completed", "succeeded"),
        ],
        output: result.output,
        failureCode: null,
      };
    }

    if (result.kind === "acceptance_unknown") {
      return failedResult(
        run,
        attempts,
        events,
        safeProviderCode(result.errorCode, "provider_execution_state_unknown"),
        "reconciliation_pending",
      );
    }
    if (result.kind === "refused") {
      return failedResult(
        run,
        attempts,
        events,
        `refused:${safeProviderCode(result.refusalCode, "provider_refusal")}`,
      );
    }
    if (result.kind === "permanent_failure") {
      return failedResult(
        run,
        attempts,
        events,
        safeProviderCode(result.errorCode, "provider_permanent_failure"),
      );
    }

    const mayFallback =
      attemptNumber === 1 &&
      input.limits.maxAttempts === 2 &&
      input.fallback !== undefined;
    if (!mayFallback) {
      return failedResult(run, attempts, events, result.reason);
    }
    let fallbackAuthorized = false;
    try {
      fallbackAuthorized = await input.authorizeFallback();
    } catch {
      return failedResult(run, attempts, events, "fallback_authorization_unknown");
    }
    if (!fallbackAuthorized) {
      return failedResult(run, attempts, events, "fallback_not_authorized");
    }
  }

  return failedResult(run, attempts, events, "provider_unavailable");
}
