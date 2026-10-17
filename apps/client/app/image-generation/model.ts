import { selectGarden, type GardenState } from "../garden-model.js";
import { readBoundedJson } from "../bounded-json.js";
import type { AiRunRecord, AiRunRequest } from "../ai-results/model.js";

export type ImageFeatureId = "nurie" | "illust";
export type ImageGenerationInput = Readonly<Record<string, string>>;
export type ImageAvailability = "loading" | "available" | "unavailable" | "error";
export type ImageGenerationState =
  | Readonly<{ kind: "idle" }>
  | Readonly<{ kind: "submitting" }>
  | Readonly<{ kind: "loading"; runId: string }>
  | Readonly<{ kind: "ready"; run: AiRunRecord; observing: boolean }>
  | Readonly<{ kind: "unknown"; runId: string | null }>
  | Readonly<{ kind: "failed"; message: string }>;

const limits = { maxBytes: 16 * 1024, tooLargeError: "IMAGE_RESPONSE_TOO_LARGE", missingBodyError: "IMAGE_RESPONSE_MISSING" };
const identifier = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(value);

export function imageFileUrl(fileId: string, download = false): string {
  if (!identifier(fileId)) throw new Error("INVALID_IMAGE_FILE_ID");
  return `/api/v1/files/${encodeURIComponent(fileId)}/content${download ? "?download=1" : ""}`;
}

export function isTerminalImageRun(run: AiRunRecord): boolean {
  return run.status === "succeeded" || run.status === "failed" || run.status === "cancelled";
}

export function canRegenerateImageRun(run: AiRunRecord): boolean {
  return isTerminalImageRun(run) && run.outcome !== null &&
    (run.status === "succeeded" || run.settlementStatus !== "reconciliation_pending");
}

export type ImageGenerationAction = "submit" | "regenerate" | null;

export function imageGenerationAction(state: ImageGenerationState, runId: string | null): ImageGenerationAction {
  if (state.kind === "ready") return canRegenerateImageRun(state.run) ? "regenerate" : null;
  if ((state.kind === "idle" || state.kind === "failed") && runId === null) return "submit";
  return null;
}

export async function fetchImageAvailability(
  request: AiRunRequest, featureId: ImageFeatureId, signal?: AbortSignal,
): Promise<ImageAvailability | "unauthorized"> {
  try {
    const response = await request("/api/v1/features", { credentials: "same-origin", ...(signal ? { signal } : {}) });
    if (response.status === 401) return "unauthorized";
    if (!response.ok) return "error";
    const body: unknown = await readBoundedJson(response, limits);
    if (!Array.isArray(body) || body.length > 20 || !body.every((entry: unknown) =>
      typeof entry === "object" && entry !== null && !Array.isArray(entry) &&
      identifier((entry as Record<string, unknown>).id) && typeof (entry as Record<string, unknown>).available === "boolean")) return "error";
    const entries = body as Array<{ id: string; available: boolean }>;
    if (new Set(entries.map((entry) => entry.id)).size !== entries.length) return "error";
    const entry = entries.find((item) => item.id === featureId);
    return entry?.available === true ? "available" : "unavailable";
  } catch (error) {
    if (signal?.aborted) throw error;
    return "error";
  }
}

export type ImageSubmission =
  | Readonly<{ kind: "accepted"; runId: string }>
  | Readonly<{ kind: "unknown" }>
  | Readonly<{ kind: "unauthorized" }>
  | Readonly<{ kind: "rejected"; message: string }>;

export async function submitImageRun(options: {
  readonly request: AiRunRequest;
  readonly featureId: ImageFeatureId;
  readonly organizationId: string;
  readonly input: ImageGenerationInput;
  readonly idempotencyKey: string;
  readonly parentRunId?: string;
  readonly signal?: AbortSignal;
}): Promise<ImageSubmission> {
  if (!identifier(options.organizationId) || !identifier(options.idempotencyKey) ||
      (options.parentRunId !== undefined && !identifier(options.parentRunId))) {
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
      const body: unknown = await readBoundedJson(response, limits);
      if (typeof body !== "object" || body === null || Array.isArray(body)) return { kind: "unknown" };
      const receipt = body as Record<string, unknown>;
      if (!identifier(receipt.run_id) || !["queued", "running", "streaming", "succeeded", "failed", "cancelled"].includes(String(receipt.status)) ||
          receipt.parent_run_id !== (options.parentRunId ?? null)) return { kind: "unknown" };
      return { kind: "accepted", runId: receipt.run_id };
    }
    if (response.status >= 500 || response.status === 408) return { kind: "unknown" };
    const message = response.status === 429 ? "利用上限に達しました。時間をおいてお試しください。"
      : response.status === 403 ? "この園では画像を生成できません。所属と権限を確認してください。"
      : response.status === 409 ? "実行の受付を確認できませんでした。履歴を確認してください。"
      : "実行を受け付けられませんでした。入力内容と利用可能な状態を確認してください。";
    return { kind: "rejected", message };
  } catch {
    return { kind: "unknown" };
  }
}

export function selectImageRunGarden(state: GardenState, params: URLSearchParams): GardenState {
  const organizationId = params.get("organizationId");
  return params.get("runId") && organizationId ? selectGarden(state, organizationId) : state;
}
