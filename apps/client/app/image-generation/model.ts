import { AI_FEATURE_SUSPENDED_CODE, AI_FEATURE_SUSPENDED_MESSAGE, EXTERNAL_AI_CONSENT_REQUIRED_CODE, EXTERNAL_AI_CONSENT_REQUIRED_MESSAGE, isRecord, ORGANIZATION_AI_KEY_UNAVAILABLE_CODE, ORGANIZATION_COST_STOPPED_CODE } from "@minori/contracts";

import { imageRefusedRun, type ImageRefusedRunHandling } from "../acceptance-recovery/table.js";
import { isConsentRequiredCode, readRejectionCode } from "../api-mutation.js";
import { selectGarden, type GardenImageStop, type GardenState } from "../garden-model.js";
import { readBoundedJson } from "../bounded-json.js";
import type { FeatureAvailability } from "../feature-availability.js";
import { isApiIdentifier } from "../api-identifier.js";
import { isRunStatus, type AiRunRecord, type AiRunRequest, type AiRunStatus } from "../ai-results/model.js";
import type { AiRunDetailState, AiRunPageError } from "../ai-results/hooks.js";
import type { ExternalAiConsentStanding } from "../consent/external-ai-standing.js";
import { runGenerationSignal, type GenerationSignal } from "../generation-done.js";

export type ImageFeatureId = "nurie" | "illust";
export type ImageGardenStop = Exclude<GardenImageStop, "suspended">;
export type RefusedGardenStop = Exclude<ImageGardenStop, "stop_line_below_one_image">;
export type ImageGenerationInput = Readonly<Record<string, string>>;
export type ImageExternalAiStop = "external_ai_needed" | "external_ai_reload" | "external_ai_unconfirmed";
export type ImageAvailability = "loading" | "retrying" | "available" | "unavailable" | GardenImageStop | ImageExternalAiStop | "consent_required" | "error";
export type UnreadableRunReason = "missing" | "other_garden" | "other_feature";
export type ImageGenerationState =
  | Readonly<{ kind: "idle" }>
  | Readonly<{ kind: "submitting" }>
  | Readonly<{ kind: "loading"; runId: string; justAccepted: boolean }>
  | Readonly<{ kind: "ready"; run: AiRunRecord; observing: boolean }>
  | Readonly<{ kind: "unknown"; runId: string | null }>
  | Readonly<{ kind: "unreadable"; runId: string; reason: UnreadableRunReason }>
  | Readonly<{ kind: "failed"; refusal: ImageRefusal }>;

const limits = { maxBytes: 16 * 1024, tooLargeError: "IMAGE_RESPONSE_TOO_LARGE", missingBodyError: "IMAGE_RESPONSE_MISSING" };

const REFUSED_RUN_STATES = {
  recheck_run: (runId) => ({ kind: "unknown", runId }),
  start_new: (runId) => ({ kind: "unreadable", runId, reason: "missing" }),
} as const satisfies Record<ImageRefusedRunHandling, (runId: string) => ImageGenerationState>;

export function imageDetailFailure(featureId: ImageFeatureId, reason: AiRunPageError, runId: string): ImageGenerationState {
  switch (reason) {
    case "consent_required":
      return { kind: "failed", refusal: { kind: "consent_required" } };
    case "forbidden":
    case "not_found":
      return REFUSED_RUN_STATES[imageRefusedRun(featureId, reason)](runId);
    case "identity_unavailable":
      return { kind: "unreadable", runId, reason: "missing" };
    case "identity_mismatch":
      return { kind: "unreadable", runId, reason: "other_garden" };
    case "unauthorized":
    case "unavailable":
    case "invalid":
      return { kind: "unknown", runId };
  }
}

export function openedRunState(detail: AiRunDetailState, opened: {
  readonly runId: string;
  readonly matchesRunGarden: boolean;
  readonly featureId: ImageFeatureId;
}): ImageGenerationState {
  const { runId } = opened;
  if (!opened.matchesRunGarden) return { kind: "unreadable", runId, reason: "other_garden" };
  switch (detail.kind) {
    case "error":
      return imageDetailFailure(opened.featureId, detail.reason, runId);
    case "loading":
      return { kind: "loading", runId, justAccepted: false };
    case "ready":
      return detail.run.featureId === opened.featureId
        ? { kind: "ready", run: detail.run, observing: detail.activity === "observing" }
        : { kind: "unreadable", runId, reason: "other_feature" };
  }
}

export function imageFileUrl(fileId: string, download = false): `/api/v1/files/${string}` {
  if (!isApiIdentifier(fileId)) throw new Error("INVALID_IMAGE_FILE_ID");
  return `/api/v1/files/${encodeURIComponent(fileId)}/content${download ? "?download=1" : ""}`;
}

export function isTerminalImageRun(run: AiRunRecord): boolean {
  return run.status === "succeeded" || run.status === "failed" || run.status === "cancelled";
}

export function imageRunSubmittedHere(state: ImageGenerationState): boolean {
  return state.kind === "submitting" || (state.kind === "loading" && state.justAccepted);
}

export function imageRunGenerating(state: ImageGenerationState): boolean {
  return imageRunSubmittedHere(state) || imageGenerationSignal(state) === "generating";
}

export function imageRunBusy(state: ImageGenerationState): boolean {
  return state.kind === "loading" || imageRunGenerating(state);
}

export function imageGenerationSignal(state: ImageGenerationState): GenerationSignal {
  switch (state.kind) {
    case "submitting":
      return "generating";
    case "ready":
      return runGenerationSignal(state.run);
    case "loading":
    case "unknown":
      return "waiting";
    case "idle":
    case "unreadable":
    case "failed":
      return "ended";
  }
}

export function canRegenerateImageRun(run: AiRunRecord): boolean {
  return isTerminalImageRun(run) && run.outcome !== null &&
    (run.status === "succeeded" || run.settlementStatus !== "reconciliation_pending");
}

export type ImageGenerationAction = "submit" | "regenerate" | null;

export function imageGenerationAction(state: ImageGenerationState, sourceRunId: string | null): ImageGenerationAction {
  if (state.kind === "ready") return canRegenerateImageRun(state.run) ? "regenerate" : null;
  const startsFresh = state.kind === "idle" || state.kind === "failed" || state.kind === "unreadable";
  return startsFresh && sourceRunId === null ? "submit" : null;
}

const AVAILABILITY_BY_EXTERNAL_AI_CONSENT = {
  loading: "loading",
  unavailable: "external_ai_unconfirmed",
  needed: "external_ai_needed",
  reload_needed: "external_ai_reload",
  granted: "available",
} as const satisfies Record<ExternalAiConsentStanding, ImageAvailability>;

export function imageAvailability({ features, retrying, featureId, gardenStop, externalAiConsent }: Readonly<{
  features: FeatureAvailability;
  retrying: boolean;
  featureId: ImageFeatureId;
  gardenStop: GardenImageStop | null;
  externalAiConsent: ExternalAiConsentStanding;
}>): ImageAvailability {
  if (gardenStop === "suspended") return gardenStop;
  if (features.kind === "loading") return "loading";
  if (retrying) return "retrying";
  if (features.kind === "failed") return "error";
  if (features.kind === "consent_required") return "consent_required";
  return features.available.has(featureId) ? gardenStop ?? AVAILABILITY_BY_EXTERNAL_AI_CONSENT[externalAiConsent] : "unavailable";
}

type ImageRunCheck = "run_check" | "acceptance_check";
export type ImageGenerationSituation = "busy" | ImageRunCheck | "checking" | Exclude<ImageAvailability, "loading" | "retrying" | "available"> | "regenerate" | "submit";

function imageRunCheck(state: ImageGenerationState): ImageRunCheck | null {
  switch (state.kind) {
    case "idle":
    case "submitting":
    case "loading":
    case "unreadable":
      return null;
    case "unknown":
      return state.runId === null ? "acceptance_check" : "run_check";
    case "ready":
    case "failed":
      return "run_check";
  }
}

export function imageGenerationSituation({ state, sourceRunId, availability }: Readonly<{ state: ImageGenerationState; sourceRunId: string | null; availability: ImageAvailability }>): ImageGenerationSituation {
  if (imageRunBusy(state)) return "busy";
  const action = imageGenerationAction(state, sourceRunId);
  const runCheck = action === null ? imageRunCheck(state) : null;
  if (runCheck !== null) return runCheck;
  switch (availability) {
    case "loading":
    case "retrying":
      return "checking";
    case "unavailable":
    case "suspended":
    case "ai_key_unavailable":
    case "cost_stopped":
    case "stop_line_below_one_image":
    case "external_ai_needed":
    case "external_ai_reload":
    case "external_ai_unconfirmed":
    case "consent_required":
    case "error":
      return availability;
    case "available":
      return action === "regenerate" ? "regenerate" : "submit";
  }
}

export type ImageSubmission =
  | Readonly<{ kind: "accepted"; runId: string }>
  | Readonly<{ kind: "unknown" }>
  | Readonly<{ kind: "unauthorized" }>
  | Readonly<{ kind: "consent_required" }>
  | Readonly<{ kind: "garden_stopped"; stop: RefusedGardenStop }>
  | Readonly<{ kind: "conflict" }>
  | Readonly<{ kind: "rejected"; message: string }>;

export type ImageRefusal = Exclude<ImageSubmission, { kind: "accepted" | "unknown" }>;

function submissionForForbiddenCode(code: string | null): ImageSubmission {
  if (isConsentRequiredCode(code)) return { kind: "consent_required" };
  switch (code) {
    case ORGANIZATION_AI_KEY_UNAVAILABLE_CODE: return { kind: "garden_stopped", stop: "ai_key_unavailable" };
    case AI_FEATURE_SUSPENDED_CODE: return { kind: "rejected", message: AI_FEATURE_SUSPENDED_MESSAGE };
    case EXTERNAL_AI_CONSENT_REQUIRED_CODE: return { kind: "rejected", message: `${EXTERNAL_AI_CONSENT_REQUIRED_MESSAGE}画面を開き直して許可してから、もう一度お試しください。` };
    default: return { kind: "rejected", message: "この園では画像を生成できません。所属と権限を確認してください。" };
  }
}

export interface ImageRunReceipt {
  readonly runId: string;
  readonly status: AiRunStatus;
}

export function decodeImageRunReceipt(value: unknown, parentRunId: string | null): ImageRunReceipt | null {
  if (!isRecord(value)) return null;
  const { run_id: runId, status, parent_run_id: parent } = value;
  return isApiIdentifier(runId) && isRunStatus(status) && parent === parentRunId ? { runId, status } : null;
}

export async function submitImageRun(options: {
  readonly request: AiRunRequest;
  readonly featureId: ImageFeatureId;
  readonly organizationId: string;
  readonly input: ImageGenerationInput;
  readonly idempotencyKey: string;
  readonly parentRunId?: string;
  readonly signal?: AbortSignal;
}): Promise<ImageSubmission> {
  if (!isApiIdentifier(options.organizationId) || !isApiIdentifier(options.idempotencyKey) ||
      (options.parentRunId !== undefined && !isApiIdentifier(options.parentRunId))) {
    return { kind: "rejected", message: "園と実行情報を確認してください。" };
  }
  try {
    const { request } = options;
    const response = await request(`/api/v1/organizations/${encodeURIComponent(options.organizationId)}/ai-runs`, {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json", "Idempotency-Key": options.idempotencyKey },
      body: JSON.stringify({ feature_id: options.featureId, input: options.input, file_ids: [],
        ...(options.parentRunId ? { parent_run_id: options.parentRunId } : {}) }),
      ...(options.signal ? { signal: options.signal } : {}),
    });
    if (response.status === 401) return { kind: "unauthorized" };
    if (response.status === 202) {
      const receipt = decodeImageRunReceipt(await readBoundedJson(response, limits), options.parentRunId ?? null);
      return receipt === null ? { kind: "unknown" } : { kind: "accepted", runId: receipt.runId };
    }
    if (response.status >= 500 || response.status === 408) return { kind: "unknown" };
    if (response.status === 403) return submissionForForbiddenCode(await readRejectionCode(response, limits));
    if (response.status === 429) {
      return await readRejectionCode(response, limits) === ORGANIZATION_COST_STOPPED_CODE
        ? { kind: "garden_stopped", stop: "cost_stopped" }
        : { kind: "rejected", message: "利用上限に達しました。時間をおいてお試しください。" };
    }
    if (response.status === 409) return { kind: "conflict" };
    return { kind: "rejected", message: "実行を受け付けられませんでした。入力内容と利用可能な状態を確認してください。" };
  } catch {
    return { kind: "unknown" };
  }
}

export function selectImageRunGarden(state: GardenState, params: URLSearchParams): GardenState {
  const organizationId = params.get("organizationId");
  return params.get("runId") && organizationId ? selectGarden(state, organizationId) : state;
}
