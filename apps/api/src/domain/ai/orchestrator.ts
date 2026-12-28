import { isRecord } from "@minori/contracts";

import { mayStartFallbackAttempt } from "./escalation.js";
import type { RunEvent, RunEventType } from "./events.js";
import {
  missingCapabilities,
  normalizeProviderResult,
  PROVIDER_CAPABILITIES,
  type ProviderAdapter,
  type ProviderCapability,
  type ProviderResult,
} from "./provider.js";
import {
  outcomeFromProviderResult,
  type DispatchRunOutcome,
  type RunOutcome,
} from "./outcome.js";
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
  readonly confirmSettlement: (attempts: readonly AiAttempt[]) => Promise<boolean>;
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

async function confirmSettlement(
  input: ExecuteAiRunInput,
  attempts: readonly AiAttempt[],
): Promise<AiRun["settlementStatus"]> {
  try {
    return (await input.confirmSettlement(attempts)) === true
      ? "settled"
      : "reconciliation_pending";
  } catch {
    return "reconciliation_pending";
  }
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
  settlementStatus: AiRun["settlementStatus"],
  outcome: DispatchRunOutcome | null,
): AiExecutionResult {
  const failed = {
    ...transitionRun(run, "failed"),
    settlementStatus,
    outcome,
  };
  return {
    run: failed,
    attempts,
    events: [...events, createEvent(run.id, events.length + 1, "failed", "failed")],
    output: null,
    failureCode,
  };
}

function pendingResult(
  run: AiRun,
  attempts: readonly AiAttempt[],
  events: readonly RunEvent[],
  failureCode: string,
): AiExecutionResult {
  return {
    run: { ...run, settlementStatus: "reconciliation_pending", outcome: null },
    attempts,
    events,
    output: null,
    failureCode,
  };
}

export async function executeAiRun(input: ExecuteAiRunInput): Promise<AiExecutionResult> {
  if (input.run.status !== "queued") {
    throw new Error("only a queued run can be executed");
  }
  if (
    !isRecord(input.preconditions) ||
    input.preconditions.durableAcceptanceConfirmed !== true ||
    input.preconditions.primaryBudgetReserved !== true
  ) {
    throw new Error("AI run execution preconditions are not confirmed");
  }
  if (
    !isRecord(input.limits) ||
    (input.limits.maxAttempts !== 1 && input.limits.maxAttempts !== 2) ||
    !Number.isSafeInteger(input.limits.maxOutputTokens) ||
    typeof input.limits.maxOutputTokens !== "number" ||
    input.limits.maxOutputTokens <= 0
  ) {
    throw new Error("AI run limits are invalid");
  }
  if (typeof input.input !== "string") {
    throw new Error("AI run input must be a string");
  }
  if (!(input.requiredCapabilities instanceof Set)) {
    throw new Error("requiredCapabilities must be a Set");
  }
  for (const capability of input.requiredCapabilities) {
    if (!PROVIDER_CAPABILITIES.includes(capability)) {
      throw new Error("requiredCapabilities contains an invalid value");
    }
  }
  if (typeof input.authorizeFallback !== "function") {
    throw new Error("authorizeFallback must be a function");
  }
  if (typeof input.commitResult !== "function" || typeof input.confirmSettlement !== "function") {
    throw new Error("AI run completion callbacks are required");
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
      const settlementStatus = await confirmSettlement(input, attempts);
      return failedResult(
        run,
        attempts,
        events,
        `unsupported_capability:${missing.join(",")}`,
        settlementStatus,
        null,
      );
    }

    let result: ProviderResult;
    try {
      result = normalizeProviderResult(
        await provider.execute({
          runId: run.id,
          attemptNumber,
          input: input.input,
          maxOutputTokens: input.limits.maxOutputTokens,
          outputSchema: null,
        }),
      );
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
        return pendingResult(run, attempts, events, "result_commit_state_unknown");
      }
      if (
        !isRecord(commit) ||
        (commit.committed !== true && commit.committed !== false)
      ) {
        return pendingResult(run, attempts, events, "result_commit_state_unknown");
      }
      if (commit.committed === false) {
        return failedResult(
          run,
          attempts,
          events,
          "result_not_committed",
          await confirmSettlement(input, attempts),
          null,
        );
      }
      const resultReference = commit.resultReference;
      if (
        typeof resultReference !== "string" ||
        resultReference.trim().length === 0
      ) {
        return pendingResult(run, attempts, events, "result_commit_state_unknown");
      }

      const committedRun = { ...run, resultReference };
      const settlementStatus = await confirmSettlement(input, attempts);
      const completed: RunOutcome = { kind: "completed", code: null };
      const succeeded = {
        ...transitionRun(committedRun, "succeeded"),
        settlementStatus,
        outcome: completed,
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
      return pendingResult(run, attempts, events, result.errorCode);
    }
    if (result.kind === "refused") {
      const settlementStatus = await confirmSettlement(input, attempts);
      return failedResult(
        run,
        attempts,
        events,
        `refused:${result.refusalCode}`,
        settlementStatus,
        outcomeFromProviderResult(result),
      );
    }
    if (result.kind === "permanent_failure") {
      const settlementStatus = await confirmSettlement(input, attempts);
      return failedResult(
        run,
        attempts,
        events,
        result.errorCode,
        settlementStatus,
        outcomeFromProviderResult(result),
      );
    }

    const mayFallback =
      mayStartFallbackAttempt(result, attemptNumber) &&
      input.limits.maxAttempts === 2 &&
      input.fallback !== undefined;
    if (!mayFallback) {
      return failedResult(
        run,
        attempts,
        events,
        result.reason,
        await confirmSettlement(input, attempts),
        outcomeFromProviderResult(result),
      );
    }
    let fallbackAuthorized = false;
    try {
      fallbackAuthorized = await input.authorizeFallback();
    } catch {
      return failedResult(
        run,
        attempts,
        events,
        "fallback_authorization_unknown",
        "reconciliation_pending",
        { kind: "failed", code: "fallback_authorization_unknown" },
      );
    }
    if (fallbackAuthorized !== true) {
      return failedResult(
        run,
        attempts,
        events,
        "fallback_not_authorized",
        await confirmSettlement(input, attempts),
        null,
      );
    }
  }

  return failedResult(run, attempts, events, "provider_unavailable", "not_started", null);
}
