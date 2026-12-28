import { scheduleAfter } from "../../platform/scheduler.js";
import {
  calculateProviderCost,
  type ProviderCostQuote,
  type ProviderUsageResult,
} from "../usage/index.js";
import { IMAGE_GENERATION_POLICY, isTextFeatureId } from "@minori/contracts";

import { executeTextFeature } from "./text-executor.js";
import { executeNurie } from "./nurie-run.js";
import { executeIllust } from "./illust-run.js";
import { storeGeneratedImage } from "./image-artifact.js";
import { mayStartFallbackAttempt, type FallbackEligibleResult } from "./escalation.js";
import { outcomeFromProviderResult } from "./outcome.js";
import {
  createDurableAiRepository,
  escalationSourceEventKey,
  fallbackDispatchKey,
  isIdentifier,
  type DispatchCandidate,
  type DispatchState,
  type DurableRunInput,
  type EscalateDispatchResult,
  type DispatchFallbackTarget,
  type DurableAttempt,
  type DispatchClaim,
} from "./persistence.js";
import {
  normalizeProviderResult,
  PROVIDER_CAPABILITIES,
  PROVIDER_PERMANENT_ERROR_CODES,
  REPAIRABLE_FAILURE_REASONS,
  type ProviderAdapter,
  type ProviderCapability,
  type ProviderPermanentErrorCode,
  type ProviderResult,
  type ProviderTokenUsage,
  type UnchargedCause,
} from "./provider.js";
import { readCurrentAiDispatchPrincipalState } from "./authorization.js";
import { userHasCurrentExternalAiConsent } from "../consent/records.js";
import type { AiRun } from "./run.js";

const MAX_LEASE_DURATION_MS = 15 * 60 * 1_000;
const MAX_OUTPUT_TOKENS = 16_384;
const PROVIDER_REQUEST_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;

export const LOCAL_DISPATCH_OUTCOMES = [
  "completed",
  "escalated",
  "failed",
  "unknown",
  "released",
  "contended",
  "skipped",
  "error",
] as const;

export type LocalDispatchOutcome = (typeof LOCAL_DISPATCH_OUTCOMES)[number];

export interface DispatchProviderContext {
  readonly runId: string;
  readonly organizationId: string;
  readonly featureId: string;
  readonly attempt: DurableAttempt;
}

export interface LocalDispatchContext extends DispatchProviderContext {
  readonly now: string;
  readonly inputJson: string;
}

export interface DispatchBlock {
  readonly kind: "blocked";
  readonly code: ProviderPermanentErrorCode;
  readonly reason: string;
}

export type AfterBatch = () => Promise<void>;

export interface DispatchReady {
  readonly kind: "ready";
  readonly adapter: ProviderAdapter;
  readonly recordResult: (result: ProviderResult) => Promise<AfterBatch | null>;
}

export type DispatchProvider = ProviderAdapter | DispatchReady | DispatchBlock;

export interface LocalAiDispatchWorkerOptions {
  /** The local D1 binding. No Queue, remote binding, or HTTP route is added. */
  readonly database: D1Database;
  /** Required only for explicitly configured image features. */
  readonly bucket?: R2Bucket;
  readonly signal?: AbortSignal;
  /** Explicit UTC clock; tests and local harnesses must provide this seam. */
  readonly now: () => string;
  readonly maxCandidates: number;
  readonly leaseDurationMs: number;
  readonly maxOutputTokens: number;
  readonly consumedUserCredits: number | ((context: DispatchProviderContext) => number | Promise<number>);
  /** A server-selected result retention expiry; never inferred by the worker. */
  readonly resultRetentionExpiresAt: (
    context: LocalDispatchContext,
  ) => string | Promise<string>;
  readonly providerCost?:
    | ProviderCostQuote
    | ((context: LocalDispatchContext, usage?: ProviderTokenUsage) => ProviderCostQuote);
  readonly provider:
    | ProviderAdapter
    | ((context: DispatchProviderContext) => DispatchProvider | Promise<DispatchProvider>);
  readonly requiredCapabilities?: ReadonlySet<ProviderCapability>;
  readonly runnable?: (context: DispatchProviderContext) => boolean;
  readonly fallback?: (context: DispatchProviderContext) => DispatchFallbackTarget | null;
}

export interface LocalDispatchRecord {
  readonly dispatchKey: string;
  readonly runId: string;
  readonly outcome: LocalDispatchOutcome;
  readonly reason?: string;
  readonly fallbackDispatchKey?: string;
}

export interface LocalAiDispatchWorkerReport {
  readonly candidates: number;
  readonly records: readonly LocalDispatchRecord[];
  readonly counts: Readonly<Record<LocalDispatchOutcome, number>>;
}

export async function runLocalAiDispatchWorker(
  options: LocalAiDispatchWorkerOptions,
): Promise<LocalAiDispatchWorkerReport> {
  validateOptions(options);
  const repository = createDurableAiRepository(options.database, { now: options.now });
  const firstNow = options.now();
  const candidates = await repository.listDispatchCandidates({
    now: firstNow,
    limit: options.maxCandidates,
  });
  const records: LocalDispatchRecord[] = [];
  const afterBatch: AfterBatch[] = [];
  for (const candidate of candidates) {
    const record = await processCandidateSafely(repository, candidate, options, afterBatch);
    records.push(record);
    if (record.fallbackDispatchKey === undefined || options.signal?.aborted === true) continue;
    let fallback: DispatchCandidate | null;
    try {
      fallback = await repository.getPendingDispatchCandidate(record.fallbackDispatchKey);
    } catch (error) {
      records.push({
        dispatchKey: record.fallbackDispatchKey,
        runId: record.runId,
        outcome: "error",
        reason: `fallback_read_failed:${safeReason(error)}`,
      });
      continue;
    }
    if (fallback !== null) records.push(await processCandidateSafely(repository, fallback, options, afterBatch));
  }
  await Promise.all(afterBatch.map((task) => task()));
  const counts = createDispatchCounts();
  for (const record of records) counts[record.outcome] += 1;
  return { candidates: candidates.length, records, counts };
}

async function processCandidateSafely(
  repository: ReturnType<typeof createDurableAiRepository>,
  candidate: DispatchCandidate,
  options: LocalAiDispatchWorkerOptions,
  afterBatch: AfterBatch[],
): Promise<LocalDispatchRecord> {
  try {
    return await processCandidate(repository, candidate, options, afterBatch);
  } catch (error) {
    return {
      dispatchKey: candidate.dispatch.dispatchKey,
      runId: candidate.run.id,
      outcome: "error",
      reason: safeReason(error),
    };
  }
}

async function processCandidate(
  repository: ReturnType<typeof createDurableAiRepository>,
  candidate: DispatchCandidate,
  options: LocalAiDispatchWorkerOptions,
  afterBatch: AfterBatch[],
): Promise<LocalDispatchRecord> {
  const base = {
    dispatchKey: candidate.dispatch.dispatchKey,
    runId: candidate.run.id,
  };

  if (candidate.dispatch.status === "leased") {
    const now = options.now();
    const marked = await repository.markExpiredDispatchUnknown({
      dispatchKey: candidate.dispatch.dispatchKey,
      now,
      usageEvent: unknownReleaseEvent(candidate, now),
    });
    return marked
      ? { ...base, outcome: "unknown", reason: "expired_lease" }
      : { ...base, outcome: "contended", reason: "lease_changed" };
  }

  if (candidate.run.status === "cancelled" && candidate.attempt.status === "queued") {
    return releaseCancelledPending(repository, candidate, options, "run_cancelled_before_claim");
  }

  const claimNow = options.now();
  let claim: DispatchClaim | null;
  try {
    claim = await repository.claimDispatch({
      dispatchKey: candidate.dispatch.dispatchKey,
      now: claimNow,
      leaseDurationMs: options.leaseDurationMs,
    });
  } catch (error) {
    return { ...base, outcome: "error", reason: safeReason(error) };
  }
  if (claim === null) {
    const latestRun = await repository.getRun(candidate.run.id);
    if (latestRun?.status === "cancelled") {
      return releaseCancelledPending(
        repository,
        { ...candidate, run: latestRun },
        options,
        "run_cancelled_before_claim",
      );
    }
    return { ...base, outcome: "contended", reason: "claim_lost" };
  }

  const currentRun = await repository.getRun(claim.dispatch.runId);
  if (!sameRunScope(currentRun, candidate) || !isActiveRunStatus(currentRun?.status)) {
    if (currentRun?.status === "cancelled") {
      return releaseCancelledBeforeProvider(repository, claim, options, "run_cancelled_before_provider");
    }
    return releaseBeforeProvider(repository, claim, options, "run_scope_changed");
  }

  let durableInput;
  try {
    durableInput = await repository.getRunInput(claim.dispatch.runId, {
      organizationId: currentRun.organizationId,
      userId: currentRun.userId,
      now: claimNow,
    });
  } catch (error) {
    return releaseBeforeProvider(
      repository,
      claim,
      options,
      `input_read_failed:${safeReason(error)}`,
      "worker_crashed_before_provider",
    );
  }
  if (durableInput === null) {
    return releaseBeforeProvider(repository, claim, options, "input_unavailable");
  }

  // Re-read the owner-bound Run, input retention, and current lifecycle state
  // immediately before invoking the Provider. The acceptance snapshot is not
  // an execution authorization for a queued dispatch.
  const beforeProviderNow = options.now();
  const beforeProviderRun = await repository.getRun(claim.dispatch.runId);
  if (!sameRunScope(beforeProviderRun, candidate) || !isActiveRunStatus(beforeProviderRun?.status)) {
    if (beforeProviderRun?.status === "cancelled") {
      return releaseCancelledBeforeProvider(repository, claim, options, "run_cancelled_before_provider");
    }
    return releaseBeforeProvider(repository, claim, options, "run_scope_changed");
  }
  try {
    const principal = await readCurrentAiDispatchPrincipalState(
      options.database,
      currentPrincipalRequest(beforeProviderRun, beforeProviderNow),
    );
    if (!principal.ok) {
      return releaseBeforeProvider(
        repository,
        claim,
        options,
        `principal_${principal.reason}`,
      );
    }
    if (!(await userHasCurrentExternalAiConsent(options.database, beforeProviderRun.userId))) {
      return releaseBeforeProvider(repository, claim, options, "external_ai_consent_missing");
    }
    const currentInput = await repository.getRunInput(claim.dispatch.runId, {
      organizationId: beforeProviderRun.organizationId,
      userId: beforeProviderRun.userId,
      now: beforeProviderNow,
    });
    if (currentInput === null) {
      return releaseBeforeProvider(repository, claim, options, "input_retention_expired");
    }
    durableInput = currentInput;
  } catch (error) {
    return releaseBeforeProvider(
      repository,
      claim,
      options,
      `principal_or_input_read_failed:${safeReason(error)}`,
      "worker_crashed_before_provider",
    );
  }

  // Re-read before resolving the Provider, then again after the factory below;
  // a local factory is an execution boundary and may observe or trigger state
  // changes before the adapter is invoked.
  const executionRun = await repository.getRun(claim.dispatch.runId);
  if (!sameRunScope(executionRun, candidate) || !isActiveRunStatus(executionRun?.status)) {
    if (executionRun?.status === "cancelled") {
      return releaseCancelledBeforeProvider(repository, claim, options, "run_cancelled_before_provider");
    }
    return releaseBeforeProvider(repository, claim, options, "run_scope_changed");
  }

  const providerContext = dispatchContext(executionRun, claim.attempt);
  if (options.runnable !== undefined && !isRunnable(options.runnable, providerContext)) {
    return failBeforeProvider(repository, claim, executionRun, options, { kind: "blocked", code: "unsupported_model", reason: "run_not_runnable" });
  }
  const imageFeature = isImageFeature(executionRun.featureId);
  if (imageFeature && options.bucket === undefined) return releaseBeforeProvider(repository, claim, options, "image_storage_not_configured");
  let resolved: DispatchProvider;
  try {
    resolved = typeof options.provider === "function" ? await options.provider(providerContext) : options.provider;
  } catch (error) {
    return releaseBeforeProvider(repository, claim, options, `provider_resolution_failed:${safeReason(error)}`);
  }
  if ("kind" in resolved && resolved.kind === "blocked") return failBeforeProvider(repository, claim, executionRun, options, resolved);
  const { adapter: provider, recordResult } = "kind" in resolved ? resolved : { adapter: resolved, recordResult: undefined };
  if (
    provider.id !== claim.attempt.providerId ||
    provider.modelId !== claim.attempt.modelId ||
    missingCapabilities(provider.capabilities, imageFeature ? new Set(["image"]) : (options.requiredCapabilities ?? new Set(["text"])))
      .length > 0
  ) {
    return releaseBeforeProvider(repository, claim, options, "provider_not_configured");
  }

  const invocationRun = await repository.getRun(claim.dispatch.runId);
  if (!sameRunScope(invocationRun, candidate) || !isActiveRunStatus(invocationRun?.status)) {
    if (invocationRun?.status === "cancelled") {
      return releaseCancelledBeforeProvider(repository, claim, options, "run_cancelled_before_provider");
    }
    return releaseBeforeProvider(repository, claim, options, "run_scope_changed");
  }

  const observed = observeProvider(provider);
  try {
    return await executeAndFinalize({ repository, candidate, claim, invocationRun, acceptedInput: durableInput, observed, options });
  } finally {
    const call = observed.call();
    if (recordResult !== undefined && call.kind === "answered") {
      const task = await recordResult(call.result);
      if (task !== null) afterBatch.push(task);
    }
  }
}

function isImageFeature(featureId: string): featureId is "nurie" | "illust" {
  return featureId === "nurie" || featureId === "illust";
}

type ProviderCall =
  | { readonly kind: "not_called" }
  | { readonly kind: "unanswered" }
  | { readonly kind: "answered"; readonly result: ProviderResult };

interface ObservedProvider {
  readonly provider: ProviderAdapter;
  readonly call: () => ProviderCall;
}

function observeProvider(adapter: ProviderAdapter): ObservedProvider {
  let call: ProviderCall = { kind: "not_called" };
  return {
    provider: {
      id: adapter.id,
      modelId: adapter.modelId,
      capabilities: adapter.capabilities,
      async execute(request, signal) {
        call = { kind: "unanswered" };
        const result = await adapter.execute(request, signal);
        call = { kind: "answered", result };
        return result;
      },
    },
    call: () => call,
  };
}

function unchargedCauseOf(call: ProviderCall): UnchargedCause | undefined {
  if (call.kind === "not_called") return "provider_not_called";
  if (call.kind === "unanswered") return undefined;
  const { result } = call;
  return result.kind === "permanent_failure" || result.kind === "repairable_failure" ? result.uncharged : undefined;
}

function meteredUsageOf(call: ProviderCall): ProviderTokenUsage | undefined {
  return call.kind === "answered" && "usage" in call.result ? call.result.usage : undefined;
}

interface ClaimedExecution {
  readonly repository: ReturnType<typeof createDurableAiRepository>;
  readonly candidate: DispatchCandidate;
  readonly claim: DispatchClaim;
  readonly invocationRun: AiRun;
  readonly acceptedInput: DurableRunInput;
  readonly observed: ObservedProvider;
  readonly options: LocalAiDispatchWorkerOptions;
}

async function executeAndFinalize(execution: ClaimedExecution): Promise<LocalDispatchRecord> {
  const { repository, candidate, claim, invocationRun, acceptedInput, observed, options } = execution;
  const base = { dispatchKey: candidate.dispatch.dispatchKey, runId: candidate.run.id };
  const { provider } = observed;
  let durableInput = acceptedInput;
  let result: ProviderResult;
  try {
    if (isImageFeature(invocationRun.featureId)) {
      const body: unknown = JSON.parse(durableInput.inputJson);
      const featureInput = typeof body === "object" && body !== null && "input" in body ? body.input : null;
      const execute = invocationRun.featureId === "nurie" ? executeNurie : executeIllust;
      const controller = new AbortController();
      const abort = () => controller.abort();
      options.signal?.addEventListener("abort", abort, { once: true });
      if (options.signal?.aborted) controller.abort();
      const cancelLeaseDeadline = scheduleAfter(leaseRemainingMs(claim.dispatch.leaseExpiresAt, options.now()), abort);
      let imageResult: Awaited<ReturnType<typeof execute>>;
      let cancelExecution: (() => void) | undefined;
      const cancelled = new Promise<Awaited<ReturnType<typeof execute>>>((resolve) => {
        cancelExecution = () => resolve({ kind: "acceptance_unknown", code: "provider_execution_state_unknown" });
        controller.signal.addEventListener("abort", cancelExecution, { once: true });
        if (controller.signal.aborted) cancelExecution();
      });
      try {
        imageResult = await Promise.race([
          execute({ runId: invocationRun.id, body: featureInput, provider, attemptNumber: claim.attempt.attemptNumber, signal: controller.signal }),
          cancelled,
        ]);
      } finally {
        cancelLeaseDeadline();
        options.signal?.removeEventListener("abort", abort);
        if (cancelExecution !== undefined) controller.signal.removeEventListener("abort", cancelExecution);
      }
      const metadata = imageResult.providerRequestId === undefined ? {} : { providerRequestId: imageResult.providerRequestId };
      switch (imageResult.kind) {
        case "completed":
          result = imageResult.image.width === 1024 && imageResult.image.height === 1024
            ? { kind: "succeeded", delivery: "complete", output: imageResult.image.pngBase64, ...metadata }
            : { kind: "repairable_failure", reason: "schema_invalid", ...metadata };
          break;
        case "empty": result = { kind: "repairable_failure", reason: "empty_output", ...metadata }; break;
        case "refused": result = { kind: "refused", refusalCode: imageResult.code, ...metadata }; break;
        case "failed": {
          const permanent = PROVIDER_PERMANENT_ERROR_CODES.find((code) => code === imageResult.code);
          const repairable = REPAIRABLE_FAILURE_REASONS.find((code) => code === imageResult.code);
          result = permanent !== undefined
            ? { kind: "permanent_failure", errorCode: permanent, ...metadata }
            : { kind: "repairable_failure", reason: repairable ?? "schema_invalid", ...metadata };
          break;
        }
        case "acceptance_unknown": result = { kind: "acceptance_unknown", errorCode: imageResult.code, ...metadata }; break;
      }
    } else if (isTextFeatureId(invocationRun.featureId)) {
      const body: unknown = JSON.parse(durableInput.inputJson);
      const featureInput = typeof body === "object" && body !== null && "input" in body ? body.input : null;
      const controller = new AbortController();
      const abort = () => controller.abort();
      options.signal?.addEventListener("abort", abort, { once: true });
      if (options.signal?.aborted) controller.abort();
      const cancelLeaseDeadline = scheduleAfter(leaseRemainingMs(claim.dispatch.leaseExpiresAt, options.now()), abort);
      let cancel: (() => void) | undefined;
      const cancelled = new Promise<ProviderResult>((resolve) => {
        cancel = () => resolve({ kind: "acceptance_unknown", errorCode: "provider_execution_state_unknown" });
        controller.signal.addEventListener("abort", cancel, { once: true });
        if (controller.signal.aborted) cancel();
      });
      try {
        result = await Promise.race([
          executeTextFeature({ featureId: invocationRun.featureId, runId: invocationRun.id, body: featureInput, provider, attemptNumber: claim.attempt.attemptNumber, signal: controller.signal }),
          cancelled,
        ]);
      } finally {
        cancelLeaseDeadline();
        options.signal?.removeEventListener("abort", abort);
        if (cancel !== undefined) controller.signal.removeEventListener("abort", cancel);
      }
    } else {
      result = await provider.execute({ runId: invocationRun.id, attemptNumber: claim.attempt.attemptNumber, input: durableInput.inputJson, maxOutputTokens: options.maxOutputTokens, outputSchema: null }, options.signal);
    }
  } catch {
    return markUnknownAfterProvider(repository, claim, options, null, "provider_execution_state_unknown");
  }

  let normalized = normalizeProviderResult(result);
  if (normalized.kind === "succeeded" && normalized.output.trim().length === 0) {
    normalized = {
      kind: "repairable_failure",
      reason: "empty_output",
      ...(normalized.providerRequestId === undefined
        ? {}
        : { providerRequestId: normalized.providerRequestId }),
    };
  }
  if (normalized.kind === "acceptance_unknown") {
    return markUnknownAfterProvider(
      repository,
      claim,
      options,
      normalized.providerRequestId ?? null,
      normalized.errorCode,
    );
  }

  // Provider completion is not enough to publish. Re-read the Run, input
  // retention, and current principal state after the Provider returns. If a
  // deletion, suspension, leave, or retention expiry raced the call, retain
  // the outcome as unknown instead of publishing or releasing it as free.
  const afterProviderNow = options.now();
  let afterProviderRun: AiRun | null;
  try {
    afterProviderRun = await repository.getRun(claim.dispatch.runId);
  } catch {
    return markUnknownAfterProvider(
      repository,
      claim,
      options,
      normalized.providerRequestId ?? null,
      "run_state_unknown_after_provider",
    );
  }
  if (
    !sameRunScope(afterProviderRun, candidate) ||
    !isActiveRunStatus(afterProviderRun?.status)
  ) {
    return markUnknownAfterProvider(
      repository,
      claim,
      options,
      normalized.providerRequestId ?? null,
      "run_scope_changed_after_provider",
    );
  }
  try {
    const principal = await readCurrentAiDispatchPrincipalState(
      options.database,
      currentPrincipalRequest(afterProviderRun, afterProviderNow),
    );
    if (!principal.ok) {
      return markUnknownAfterProvider(
        repository,
        claim,
        options,
        normalized.providerRequestId ?? null,
        `principal_${principal.reason}_after_provider`,
      );
    }
    const currentInput = await repository.getRunInput(claim.dispatch.runId, {
      organizationId: afterProviderRun.organizationId,
      userId: afterProviderRun.userId,
      now: afterProviderNow,
    });
    if (currentInput === null) {
      return markUnknownAfterProvider(
        repository,
        claim,
        options,
        normalized.providerRequestId ?? null,
        "input_retention_expired_after_provider",
      );
    }
    durableInput = currentInput;
  } catch (error) {
    return markUnknownAfterProvider(
      repository,
      claim,
      options,
      normalized.providerRequestId ?? null,
      `principal_or_input_state_unknown_after_provider:${safeReason(error)}`,
    );
  }

  if (normalized.kind === "succeeded") {
    const providerRequestId = normalized.providerRequestId ?? null;
    const retentionPolicyNow = options.now();
    const resultRetentionExpiresAt = await safeRetentionExpiry(options, {
      now: retentionPolicyNow,
      ...dispatchContext(afterProviderRun, claim.attempt),
      inputJson: durableInput.inputJson,
    });
    if (resultRetentionExpiresAt === null) {
      return markUnknownAfterProvider(
        repository,
        claim,
        options,
        providerRequestId,
        "result_retention_unknown",
      );
    }

    // The retention policy may be asynchronous. Re-read every execution
    // precondition after it returns; the earlier clock/input/lease snapshot is
    // no longer authoritative.
    const finalizationNow = options.now();
    if (!isFutureUtcTimestamp(resultRetentionExpiresAt, finalizationNow)) {
      return markUnknownAfterProvider(
        repository,
        claim,
        options,
        providerRequestId,
        "result_retention_expired_at_finalize",
      );
    }
    const latestDispatch = await repository.getDispatch(claim.dispatch.dispatchKey);
    if (
      latestDispatch === null ||
      latestDispatch.status !== "leased" ||
      latestDispatch.leaseToken !== claim.claimToken ||
      !isLeaseActive(latestDispatch.leaseExpiresAt, finalizationNow)
    ) {
      return recoverLostLease(repository, claim, options, "finalization_lease_changed");
    }
    const latestRun = await repository.getRun(claim.dispatch.runId);
    if (!sameRunScope(latestRun, candidate) || !isActiveRunStatus(latestRun?.status)) {
      return markUnknownAfterProvider(
        repository,
        claim,
        options,
        providerRequestId,
        "run_scope_changed_at_finalize",
      );
    }
    try {
      const finalizationInput = await repository.getRunInput(claim.dispatch.runId, {
        organizationId: latestRun.organizationId,
        userId: latestRun.userId,
        now: finalizationNow,
      });
      if (finalizationInput === null) {
        return markUnknownAfterProvider(
          repository,
          claim,
          options,
          providerRequestId,
          "input_retention_expired_at_finalize",
        );
      }
      durableInput = finalizationInput;
    } catch (error) {
      return markUnknownAfterProvider(
        repository,
        claim,
        options,
        providerRequestId,
        `input_state_unknown_at_finalize:${safeReason(error)}`,
      );
    }
    const usage = resolveProviderUsage(options.providerCost, {
      now: finalizationNow,
      ...dispatchContext(latestRun, claim.attempt),
      inputJson: durableInput.inputJson,
    }, meteredUsageOf(observed.call()));
    let finalized: boolean;
    try {
      finalized = await finalizeResult(
        repository,
        claim,
        latestRun,
        options,
        finalizationNow,
        normalized.output,
        providerRequestId,
        resultRetentionExpiresAt,
        usage,
      );
    } catch {
      return markUnknownAfterProvider(
        repository,
        claim,
        options,
        providerRequestId,
        "result_finalize_state_unknown",
      );
    }
    if (finalized === true) return { ...base, outcome: "completed" };
    return recoverLostLease(repository, claim, options, "result_finalize_not_committed");
  }

  const finalizationNow = options.now();
  const providerRequestId = normalized.providerRequestId ?? null;
  const unchargedCause = unchargedCauseOf(observed.call());
  const usage = unchargedCause !== undefined ? unchargedUsage(claim.attempt, unchargedCause) : resolveProviderUsage(options.providerCost, {
    now: finalizationNow,
    ...dispatchContext(afterProviderRun, claim.attempt),
    inputJson: durableInput.inputJson,
  }, meteredUsageOf(observed.call()));
  let failureOutcome = outcomeFromProviderResult(normalized);
  let escalationNote: string | null = null;
  if (mayStartFallbackAttempt(normalized, claim.attempt.attemptNumber)) {
    const fallback = resolveFallback(options.fallback, dispatchContext(afterProviderRun, claim.attempt));
    const escalation: EscalationAttempt | null = fallback === null
      ? null
      : usage.status !== "known"
        ? { kind: "skipped", reason: "attempt_cost_unknown" }
        : await escalateToFallback(repository, claim, afterProviderRun, options, normalized, usage.cost, fallback, finalizationNow);
    if (escalation?.kind === "escalated") {
      return { ...base, outcome: "escalated", reason: normalized.reason, fallbackDispatchKey: escalation.dispatchKey };
    }
    if (escalation?.kind === "unknown") failureOutcome = { kind: "failed", code: "fallback_authorization_unknown" };
    if (escalation !== null) escalationNote = escalation.kind === "unknown" ? "fallback_state_unknown" : escalation.reason;
  }
  let failed: boolean;
  try {
    failed = await repository.finalizeDispatch({
      dispatchKey: claim.dispatch.dispatchKey,
      claimToken: claim.claimToken,
      now: finalizationNow,
      outcome: failureOutcome,
      requireInputRetention: true,
      ...(providerRequestId === null ? {} : { providerRequestId }),
      usageEvent: releaseUsageEvent(
        afterProviderRun,
        claim.attempt,
        finalizationNow,
        providerRequestId,
        usage,
        normalized.kind === "refused" ? "refused" : "failed",
      ),
    });
  } catch {
    return markUnknownAfterProvider(
      repository,
      claim,
      options,
      providerRequestId,
      "failed_finalize_state_unknown",
    );
  }
  if (failed === true) {
    const reason = failureReason(normalized);
    return { ...base, outcome: "failed", reason: escalationNote === null ? reason : `${reason}:${escalationNote}` };
  }
  return recoverLostLease(repository, claim, options, "failed_finalize_not_committed");
}

type EscalationAttempt =
  | { readonly kind: "escalated"; readonly dispatchKey: string }
  | { readonly kind: "skipped"; readonly reason: string }
  | { readonly kind: "unknown" };

async function escalateToFallback(
  repository: ReturnType<typeof createDurableAiRepository>,
  claim: DispatchClaim,
  run: AiRun,
  options: LocalAiDispatchWorkerOptions,
  result: FallbackEligibleResult,
  attemptCost: ProviderCostQuote,
  fallback: DispatchFallbackTarget,
  now: string,
): Promise<EscalationAttempt> {
  const providerRequestId = normalizeProviderRequestId(result.providerRequestId);
  try {
    const escalation = await repository.escalateDispatch({
      dispatchKey: claim.dispatch.dispatchKey,
      claimToken: claim.claimToken,
      now,
      fallback: { providerId: fallback.providerId, modelId: fallback.modelId },
      usageEvent: {
        type: "escalate",
        organizationId: run.organizationId,
        userId: run.userId,
        featureId: run.featureId,
        runId: run.id,
        attemptId: claim.attempt.id,
        providerRequestId,
        sourceEventKey: escalationSourceEventKey(run.id, claim.attempt.id),
        occurredAt: now,
        providerCost: attemptCost,
        fallbackProviderCostJpyMicros: fallback.reservedProviderCostJpyMicros,
      },
    });
    if (escalation.kind === "escalated") return escalation;
    return { kind: "skipped", reason: ESCALATION_SKIPPED_REASONS[escalation.kind] };
  } catch (error) {
    let stored: DispatchState | null;
    try {
      stored = await repository.getDispatch(fallbackDispatchKey(run.id));
    } catch {
      return { kind: "unknown" };
    }
    return stored === null
      ? { kind: "skipped", reason: `fallback_failed:${safeReason(error)}` }
      : { kind: "escalated", dispatchKey: stored.dispatchKey };
  }
}

const ESCALATION_SKIPPED_REASONS = {
  not_authorized: "fallback_quota_exceeded",
  cost_stopped: "fallback_cost_stopped",
  not_escalated: "fallback_state_changed",
} as const satisfies Record<Exclude<EscalateDispatchResult["kind"], "escalated">, string>;

function resolveFallback(
  fallback: LocalAiDispatchWorkerOptions["fallback"],
  context: DispatchProviderContext,
): DispatchFallbackTarget | null {
  if (fallback === undefined) return null;
  try {
    const target = fallback(context);
    return target !== null &&
      isIdentifier(target.providerId) &&
      isIdentifier(target.modelId) &&
      (target.providerId !== context.attempt.providerId || target.modelId !== context.attempt.modelId) &&
      Number.isSafeInteger(target.reservedProviderCostJpyMicros) &&
      target.reservedProviderCostJpyMicros > 0
      ? target
      : null;
  } catch {
    return null;
  }
}

async function finalizeResult(
  repository: ReturnType<typeof createDurableAiRepository>,
  claim: DispatchClaim,
  run: AiRun,
  options: LocalAiDispatchWorkerOptions,
  now: string,
  output: string,
  providerRequestId: string | null,
  retentionExpiresAt: string,
  providerUsage: ProviderUsageResult,
): Promise<boolean> {
  const imageFeature = isImageFeature(run.featureId);
  const result = imageFeature
    ? await storeGeneratedImage({ database: options.database, bucket: requireImageBucket(options.bucket), run, output, retentionExpiresAt, now })
    : { reference: `local-result:${run.id}:${claim.attempt.id}`, content: output, retentionExpiresAt };
  const consumedUserCredits = imageFeature
    ? IMAGE_GENERATION_POLICY.successImageCredits
    : await resolveConsumedUserCredits(options.consumedUserCredits, dispatchContext(run, claim.attempt));
  const clockReadAfterStorageRace = options.now();
  return repository.finalizeDispatch({
    dispatchKey: claim.dispatch.dispatchKey,
    claimToken: claim.claimToken,
    now: clockReadAfterStorageRace,
    outcome: { kind: "completed", code: null },
    requireInputRetention: true,
    ...(providerRequestId === null ? {} : { providerRequestId }),
    result,
    usageEvent: settleUsageEvent(
      run,
      claim.attempt,
      now,
      providerRequestId,
      providerUsage,
      consumedUserCredits,
    ),
  });
}

async function releaseBeforeProvider(
  repository: ReturnType<typeof createDurableAiRepository>,
  claim: DispatchClaim,
  options: LocalAiDispatchWorkerOptions,
  reason: string,
  errorCode: "provider_not_called" | "dispatch_not_started" | "worker_crashed_before_provider" =
    "provider_not_called",
): Promise<LocalDispatchRecord> {
  const now = options.now();
  const released = await repository.releaseDispatch(
    {
      dispatchKey: claim.dispatch.dispatchKey,
      claimToken: claim.claimToken,
      now,
    },
    errorCode,
  );
  if (!released) {
    const run = await repository.getRun(claim.dispatch.runId);
    if (run?.status === "cancelled" && run.settlementStatus === "not_started") {
      return releaseCancelledBeforeProvider(repository, claim, options, reason);
    }
  }
  return released
    ? { dispatchKey: claim.dispatch.dispatchKey, runId: claim.dispatch.runId, outcome: "released", reason }
    : { dispatchKey: claim.dispatch.dispatchKey, runId: claim.dispatch.runId, outcome: "contended", reason: `${reason}:lease_changed` };
}

async function releaseCancelledBeforeProvider(
  repository: ReturnType<typeof createDurableAiRepository>,
  claim: DispatchClaim,
  options: LocalAiDispatchWorkerOptions,
  reason: string,
): Promise<LocalDispatchRecord> {
  const now = options.now();
  const run = await repository.getRun(claim.dispatch.runId);
  if (run === null) {
    return {
      dispatchKey: claim.dispatch.dispatchKey,
      runId: claim.dispatch.runId,
      outcome: "error",
      reason: `${reason}:run_missing`,
    };
  }
  if (run.status !== "cancelled" || run.settlementStatus !== "not_started") {
    return {
      dispatchKey: claim.dispatch.dispatchKey,
      runId: claim.dispatch.runId,
      outcome: "contended",
      reason: `${reason}:state_changed`,
    };
  }
  let released: boolean;
  try {
    released = await repository.finalizeDispatch({
      dispatchKey: claim.dispatch.dispatchKey,
      claimToken: claim.claimToken,
      now,
      outcome: { kind: "failed", code: "provider_permanent_failure" },
      usageEvent: releaseUsageEvent(
        run,
        claim.attempt,
        now,
        null,
        unchargedUsage(claim.attempt, "provider_not_called"),
        "cancelled",
      ),
    });
  } catch (error) {
    return {
      dispatchKey: claim.dispatch.dispatchKey,
      runId: claim.dispatch.runId,
      outcome: "error",
      reason: `${reason}:${safeReason(error)}`,
    };
  }
  return released
    ? { dispatchKey: claim.dispatch.dispatchKey, runId: claim.dispatch.runId, outcome: "released", reason }
    : recoverLostLease(repository, claim, options, `${reason}:lease_changed`);
}

function isRunnable(
  runnable: NonNullable<LocalAiDispatchWorkerOptions["runnable"]>,
  context: DispatchProviderContext,
): boolean {
  try {
    return runnable(context) === true;
  } catch {
    return false;
  }
}

async function failBeforeProvider(
  repository: ReturnType<typeof createDurableAiRepository>,
  claim: DispatchClaim,
  run: AiRun,
  options: LocalAiDispatchWorkerOptions,
  { code, reason }: DispatchBlock,
): Promise<LocalDispatchRecord> {
  const now = options.now();
  let finalized: boolean;
  try {
    finalized = await repository.finalizeDispatch({
      dispatchKey: claim.dispatch.dispatchKey,
      claimToken: claim.claimToken,
      now,
      outcome: { kind: "failed", code },
      usageEvent: releaseUsageEvent(run, claim.attempt, now, null, unchargedUsage(claim.attempt, "provider_not_called"), "failed"),
    });
  } catch (error) {
    return { dispatchKey: claim.dispatch.dispatchKey, runId: claim.dispatch.runId, outcome: "error", reason: `${reason}:${safeReason(error)}` };
  }
  return finalized
    ? { dispatchKey: claim.dispatch.dispatchKey, runId: claim.dispatch.runId, outcome: "failed", reason }
    : recoverLostLease(repository, claim, options, `${reason}:lease_changed`);
}

async function releaseCancelledPending(
  repository: ReturnType<typeof createDurableAiRepository>,
  candidate: DispatchCandidate,
  options: LocalAiDispatchWorkerOptions,
  reason: string,
): Promise<LocalDispatchRecord> {
  const now = options.now();
  let released: boolean;
  try {
    released = await repository.releaseCancelledDispatch({
      dispatchKey: candidate.dispatch.dispatchKey,
      now,
      usageEvent: releaseUsageEvent(
        candidate.run,
        candidate.attempt,
        now,
        null,
        unchargedUsage(candidate.attempt, "provider_not_called"),
        "cancelled",
      ),
    });
  } catch (error) {
    return {
      dispatchKey: candidate.dispatch.dispatchKey,
      runId: candidate.run.id,
      outcome: "error",
      reason: `${reason}:${safeReason(error)}`,
    };
  }
  return released
    ? { dispatchKey: candidate.dispatch.dispatchKey, runId: candidate.run.id, outcome: "released", reason }
    : { dispatchKey: candidate.dispatch.dispatchKey, runId: candidate.run.id, outcome: "contended", reason: `${reason}:state_changed` };
}

async function markUnknownAfterProvider(
  repository: ReturnType<typeof createDurableAiRepository>,
  claim: DispatchClaim,
  options: LocalAiDispatchWorkerOptions,
  providerRequestId: string | null,
  reason: string,
): Promise<LocalDispatchRecord> {
  const now = options.now();
  const run = await repository.getRun(claim.dispatch.runId);
  if (run === null) {
    return { dispatchKey: claim.dispatch.dispatchKey, runId: claim.dispatch.runId, outcome: "error", reason: `${reason}:run_missing` };
  }
  const marked = await repository.markDispatchUnknown({
    dispatchKey: claim.dispatch.dispatchKey,
    claimToken: claim.claimToken,
    now,
    usageEvent: unknownReleaseEvent(
      {
        dispatch: claim.dispatch,
        run,
        attempt: claim.attempt,
      },
      now,
      providerRequestId,
    ),
  });
  return marked
    ? { dispatchKey: claim.dispatch.dispatchKey, runId: claim.dispatch.runId, outcome: "unknown", reason }
    : recoverLostLease(repository, claim, options, `${reason}:lease_changed`);
}

async function recoverLostLease(
  repository: ReturnType<typeof createDurableAiRepository>,
  claim: DispatchClaim,
  options: LocalAiDispatchWorkerOptions,
  reason: string,
): Promise<LocalDispatchRecord> {
  const now = options.now();
  const latest = await repository.getDispatch(claim.dispatch.dispatchKey);
  if (
    latest?.status === "leased" &&
    latest.leaseExpiresAt !== null &&
    Date.parse(latest.leaseExpiresAt) <= Date.parse(now)
  ) {
    const run = await repository.getRun(claim.dispatch.runId);
    if (run !== null) {
      const marked = await repository.markExpiredDispatchUnknown({
        dispatchKey: claim.dispatch.dispatchKey,
        now,
        usageEvent: unknownReleaseEvent(
          { dispatch: latest, run, attempt: claim.attempt },
          now,
        ),
      });
      if (marked) {
        return {
          dispatchKey: claim.dispatch.dispatchKey,
          runId: claim.dispatch.runId,
          outcome: "unknown",
          reason: `${reason}:expired_lease`,
        };
      }
    }
  }
  return {
    dispatchKey: claim.dispatch.dispatchKey,
    runId: claim.dispatch.runId,
    outcome: "error",
    reason,
  };
}

function sameRunScope(
  run: AiRun | null,
  candidate: DispatchCandidate,
): run is AiRun {
  return (
    run !== null &&
    run.id === candidate.run.id &&
    run.organizationId === candidate.run.organizationId &&
    run.userId === candidate.run.userId &&
    run.featureId === candidate.run.featureId &&
    run.settlementStatus === "not_started"
  );
}

function isActiveRunStatus(status: AiRun["status"] | undefined): boolean {
  return status === "running" || status === "streaming";
}

function requireImageBucket(bucket: R2Bucket | undefined): R2Bucket {
  if (bucket === undefined) throw new Error("IMAGE_STORAGE_NOT_CONFIGURED");
  return bucket;
}

function leaseRemainingMs(leaseExpiresAt: string | null, now: string): number {
  const remaining = leaseExpiresAt === null ? Number.NaN : Date.parse(leaseExpiresAt) - Date.parse(now);
  return Number.isNaN(remaining) ? 1 : Math.max(1, remaining);
}

function isLeaseActive(leaseExpiresAt: string | null, now: string): boolean {
  return leaseExpiresAt !== null && Date.parse(leaseExpiresAt) > Date.parse(now);
}

function isFutureUtcTimestamp(value: string, now: string): boolean {
  const parsed = Date.parse(value);
  return (
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(value) &&
    Number.isFinite(parsed) &&
    new Date(parsed).toISOString() === value &&
    parsed > Date.parse(now)
  );
}

function currentPrincipalRequest(run: AiRun, now: string) {
  return {
    userId: run.userId,
    organizationId: run.organizationId,
    nowEpochMs: Date.parse(now),
  };
}

function normalizeProviderRequestId(value: unknown): string | null {
  return typeof value === "string" && PROVIDER_REQUEST_ID_PATTERN.test(value) ? value : null;
}

function resolveProviderUsage(
  quote: LocalAiDispatchWorkerOptions["providerCost"],
  context: LocalDispatchContext,
  usage: ProviderTokenUsage | undefined,
): ProviderUsageResult {
  if (quote === undefined) return { status: "unknown" };
  let candidate: ProviderCostQuote;
  try {
    candidate = typeof quote === "function" ? quote(context, usage) : quote;
    const recalculated = calculateProviderCost(candidate);
    if (
      candidate.providerId !== context.attempt.providerId ||
      candidate.modelId !== context.attempt.modelId ||
      candidate.nativeCostMicros !== recalculated.nativeCostMicros ||
      candidate.jpyCostMicros !== recalculated.jpyCostMicros
    ) {
      return { status: "unknown" };
    }
  } catch {
    return { status: "unknown" };
  }
  return { status: "known", cost: candidate };
}

async function safeRetentionExpiry(
  options: LocalAiDispatchWorkerOptions,
  context: LocalDispatchContext,
): Promise<string | null> {
  try {
    const value = await options.resultRetentionExpiresAt(context);
    return typeof value === "string" ? value : null;
  } catch {
    return null;
  }
}

function settleUsageEvent(
  run: DispatchCandidate["run"],
  attempt: DurableAttempt,
  now: string,
  providerRequestId: string | null,
  providerUsage: ProviderUsageResult,
  consumedUserCredits: number,
) {
  return {
    type: "settle" as const,
    organizationId: run.organizationId,
    userId: run.userId,
    featureId: run.featureId,
    runId: run.id,
    attemptId: attempt.id,
    providerRequestId,
    sourceEventKey: `reservation:${run.id}:settle:${attempt.id}`,
    occurredAt: now,
    consumedUserCredits,
    providerUsage,
  };
}

function releaseUsageEvent(
  run: DispatchCandidate["run"],
  attempt: DurableAttempt,
  now: string,
  providerRequestId: string | null,
  providerUsage: ProviderUsageResult,
  reason: "cancelled" | "failed" | "refused",
) {
  return {
    type: "release" as const,
    organizationId: run.organizationId,
    userId: run.userId,
    featureId: run.featureId,
    runId: run.id,
    attemptId: attempt.id,
    providerRequestId,
    sourceEventKey: `reservation:${run.id}:release:${attempt.id}`,
    occurredAt: now,
    reason,
    providerUsage,
  };
}

const UNCHARGED_PRICING_VERSIONS: Readonly<Record<UnchargedCause, string>> = {
  provider_not_called: "local-provider-not-called-v1",
  provider_rejected_request: "provider-rejected-request-v1",
};

function unchargedUsage(attempt: DurableAttempt, cause: UnchargedCause): ProviderUsageResult {
  return {
    status: "known",
    cost: {
      providerId: attempt.providerId,
      modelId: attempt.modelId,
      currency: "JPY",
      pricingVersion: UNCHARGED_PRICING_VERSIONS[cause],
      fxVersion: UNCHARGED_PRICING_VERSIONS[cause],
      fxNumeratorJpyMicros: 1,
      fxDenominatorNativeMicros: 1,
      usageLines: [
        {
          unitType: cause,
          quantity: 0,
          rateNumeratorNativeMicros: 0,
          rateDenominatorUnits: 1,
        },
      ],
      nativeCostMicros: 0,
      jpyCostMicros: 0,
    },
  };
}

function unknownReleaseEvent(
  candidate: DispatchCandidate,
  now: string,
  providerRequestId: string | null = candidate.attempt.providerRequestId,
) {
  const normalizedProviderRequestId = normalizeProviderRequestId(providerRequestId);
  return {
    type: "release" as const,
    organizationId: candidate.run.organizationId,
    userId: candidate.run.userId,
    featureId: candidate.run.featureId,
    runId: candidate.run.id,
    attemptId: candidate.attempt.id,
    providerRequestId: normalizedProviderRequestId,
    sourceEventKey: `reservation:${candidate.run.id}:unknown:${candidate.attempt.id}`,
    occurredAt: now,
    reason: "failed" as const,
    providerUsage: { status: "unknown" as const },
  };
}

function failureReason(result: Exclude<ProviderResult, { kind: "succeeded" | "acceptance_unknown" }>): string {
  if (result.kind === "repairable_failure") return result.reason;
  if (result.kind === "refused") return `refused:${result.refusalCode}`;
  return result.errorCode;
}

function missingCapabilities(
  available: ReadonlySet<ProviderCapability>,
  required: ReadonlySet<ProviderCapability>,
): readonly ProviderCapability[] {
  return [...required].filter((capability) => !available.has(capability));
}

function validateOptions(options: LocalAiDispatchWorkerOptions): void {
  if (typeof options !== "object" || options === null) throw new Error("worker options are required");
  if (typeof options.now !== "function" || typeof options.resultRetentionExpiresAt !== "function") {
    throw new Error("worker clock and retention policy are required");
  }
  if (!Number.isSafeInteger(options.maxCandidates) || options.maxCandidates < 1 || options.maxCandidates > 100) {
    throw new Error("maxCandidates must be between 1 and 100");
  }
  if (!Number.isSafeInteger(options.leaseDurationMs) || options.leaseDurationMs < 1 || options.leaseDurationMs > MAX_LEASE_DURATION_MS) {
    throw new Error(`leaseDurationMs must be between 1 and ${MAX_LEASE_DURATION_MS}`);
  }
  if (!Number.isSafeInteger(options.maxOutputTokens) || options.maxOutputTokens < 1 || options.maxOutputTokens > MAX_OUTPUT_TOKENS) {
    throw new Error(`maxOutputTokens must be between 1 and ${MAX_OUTPUT_TOKENS}`);
  }
  if (
    typeof options.consumedUserCredits !== "function" &&
    (!Number.isSafeInteger(options.consumedUserCredits) || options.consumedUserCredits < 0)
  ) {
    throw new Error("consumedUserCredits must be a non-negative safe integer");
  }
  const required = options.requiredCapabilities ?? new Set<ProviderCapability>(["text"]);
  for (const capability of required) {
    if (!PROVIDER_CAPABILITIES.includes(capability)) throw new Error("requiredCapabilities is invalid");
  }
}

function dispatchContext(run: AiRun, attempt: DurableAttempt): DispatchProviderContext {
  return { runId: run.id, organizationId: run.organizationId, featureId: run.featureId, attempt };
}

async function resolveConsumedUserCredits(
  consumed: LocalAiDispatchWorkerOptions["consumedUserCredits"],
  context: DispatchProviderContext,
): Promise<number> {
  const credits = typeof consumed === "function" ? await consumed(context) : consumed;
  if (!Number.isSafeInteger(credits) || credits < 0) throw new Error("consumedUserCredits must be a non-negative safe integer");
  return credits;
}

function safeReason(error: unknown): string {
  if (
    error instanceof Error &&
    [
      "Error",
      "TypeError",
      "RangeError",
      "SyntaxError",
      "AggregateError",
      "DurableAiRepositoryError",
      "UsageRepositoryError",
    ].includes(error.name)
  ) {
    return error.name;
  }
  return "worker_error";
}

export function createDispatchCounts(): Record<LocalDispatchOutcome, number> {
  return { completed: 0, escalated: 0, failed: 0, unknown: 0, released: 0, contended: 0, skipped: 0, error: 0 };
}
