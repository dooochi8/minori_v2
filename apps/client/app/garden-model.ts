import {
  COST_STOPPED_IMAGE_FEATURE_IDS,
  decodeOrganizationAiKeyAttention,
  decodeOrganizationCostAttention,
  isApiIdentifier,
  isCore6FeatureId,
  isOneOf,
  isRecord,
  isTextFeatureId,
  readKnownIds,
  type Core6FeatureId,
  type OrganizationAiKeyAttention,
  type OrganizationCostAttention,
  type TextFeatureId,
} from "@minori/contracts";

import { readBoundedJson } from "./bounded-json.js";
import { apiFetch } from "./platform/api-fetch.js";

export const GARDENS_PATH = "/api/v1/organizations";

export const GARDEN_ROLES = ["owner", "admin", "member"] as const;
export type GardenRole = (typeof GARDEN_ROLES)[number];
// These are transport safety limits, not a product-level membership quota.
export const GARDEN_LIST_MAX_ITEMS = 128;
export const GARDEN_IDENTIFIER_MAX_LENGTH = 128;
export const GARDEN_NAME_MAX_LENGTH = 256;
export const GARDEN_SLUG_MAX_LENGTH = 128;
export const GARDEN_RESPONSE_MAX_BYTES = 128 * 1024;

export interface GardenSummary {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly role: GardenRole;
  readonly suspendedFeatureIds: readonly Core6FeatureId[];
  readonly aiKeys: OrganizationAiKeyAttention;
  readonly aiCost: OrganizationCostAttention;
}

export interface ParsedGardenResponse {
  readonly userId: string;
  readonly organizations: readonly GardenSummary[];
}

export type GardenFetchResult =
  | Readonly<{ kind: "unconnected" }>
  | Readonly<{ kind: "unauthorized" }>
  | Readonly<{ kind: "identity_unavailable" }>
  | Readonly<{ kind: "identity_mismatch" }>
  | Readonly<{ kind: "failed"; message: string }>
  | Readonly<{
      kind: "ready";
      userId: string;
      gardens: readonly GardenSummary[];
    }>;

export type GardenState =
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "unconnected" }>
  | Readonly<{ kind: "empty" }>
  | Readonly<{ kind: "failed"; message: string }>
  | Readonly<{
      kind: "ready";
      gardens: readonly GardenSummary[];
      selectedGardenId: string;
    }>;

export type GardenNotice = Exclude<GardenState["kind"], "loading" | "ready">;

export function shellGardenNotice(state: GardenState): GardenNotice | null {
  switch (state.kind) {
    case "loading":
    case "ready":
      return null;
    case "unconnected":
    case "empty":
    case "failed":
      return state.kind;
  }
}

const MANAGER_ROLES: readonly GardenRole[] = ["owner", "admin"];

export function managesGarden(garden: GardenSummary): boolean {
  return MANAGER_ROLES.includes(garden.role);
}

export function canManageAnyGarden(state: GardenState): boolean {
  return state.kind === "ready" && state.gardens.some(managesGarden);
}

export function selectedGarden(state: GardenState): GardenSummary | undefined {
  return state.kind === "ready" ? state.gardens.find((garden) => garden.id === state.selectedGardenId) : undefined;
}

export function selectedOwnedGarden(state: GardenState): GardenSummary | undefined {
  const selected = selectedGarden(state);
  return selected?.role === "owner" ? selected : undefined;
}

export function selectedManagedGarden(state: GardenState): GardenSummary | undefined {
  const selected = selectedGarden(state);
  return selected !== undefined && managesGarden(selected) ? selected : undefined;
}

export type GardenFeatureStop = "suspended" | "ai_key_unavailable";

export function gardenFeatureStop(garden: GardenSummary | undefined, featureId: Core6FeatureId): GardenFeatureStop | null {
  if (garden?.suspendedFeatureIds.includes(featureId)) return "suspended";
  return garden?.aiKeys.blockedFeatureIds.includes(featureId) ? "ai_key_unavailable" : null;
}

export type GardenTextStop = GardenFeatureStop | "search_cost_stopped";
export type GardenImageStop = GardenFeatureStop | "cost_stopped" | "stop_line_below_one_image";
export type GardenGenerationStop = GardenTextStop | GardenImageStop;

export function gardenTextStop(garden: GardenSummary | undefined, featureId: TextFeatureId): GardenTextStop | null {
  return gardenFeatureStop(garden, featureId) ?? (isCostStopped(garden, featureId) ? "search_cost_stopped" : null);
}

export function gardenImageStop(garden: GardenSummary | undefined, featureId: (typeof COST_STOPPED_IMAGE_FEATURE_IDS)[number]): GardenImageStop | null {
  const stop = gardenFeatureStop(garden, featureId);
  if (stop !== null || !isCostStopped(garden, featureId)) return stop;
  return garden?.aiCost.stopLineBelowOneImage ? "stop_line_below_one_image" : "cost_stopped";
}

export function gardenGenerationStop(garden: GardenSummary | undefined, featureId: Core6FeatureId): GardenGenerationStop | null {
  if (isTextFeatureId(featureId)) return gardenTextStop(garden, featureId);
  return isOneOf(COST_STOPPED_IMAGE_FEATURE_IDS, featureId) ? gardenImageStop(garden, featureId) : gardenFeatureStop(garden, featureId);
}

function isCostStopped(garden: GardenSummary | undefined, featureId: Core6FeatureId): boolean {
  return garden !== undefined && isOneOf(garden.aiCost.stoppedFeatureIds, featureId);
}

export type GardenRecheck = "updated" | "kept";

export interface GenerationBlock {
  readonly stop: Exclude<GardenGenerationStop, "suspended">;
  readonly reader: "owner" | "staff";
}

export function selectedGenerationBlock(state: GardenState, featureId: Core6FeatureId): GenerationBlock | null {
  const garden = selectedGarden(state);
  const stop = gardenGenerationStop(garden, featureId);
  return stop === null || stop === "suspended" ? null : { stop, reader: garden?.role === "owner" ? "owner" : "staff" };
}

export const GARDEN_FETCH_ERROR_MESSAGE =
  "園情報を取得できませんでした。時間をおいて再度お試しください。";

function isNonEmptyIdentifier(
  value: unknown,
  maxLength = GARDEN_IDENTIFIER_MAX_LENGTH,
): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= maxLength &&
    value.trim() === value
  );
}

function readAsMember(garden: Omit<GardenSummary, "role">): GardenSummary {
  return { ...garden, role: "member", aiKeys: { ...garden.aiKeys, failingProviders: [] }, aiCost: { ...garden.aiCost, reached: null } };
}

function decodeGardenSummary(value: unknown): GardenSummary | null {
  if (!isRecord(value)) return null;
  const { id, name, slug, role } = value;
  const suspendedFeatureIds = readKnownIds(value.suspendedFeatureIds, isCore6FeatureId);
  const aiKeys = decodeOrganizationAiKeyAttention(value.aiKeys);
  const aiCost = decodeOrganizationCostAttention(value.aiCost);
  if (
    !isNonEmptyIdentifier(id) ||
    !isNonEmptyIdentifier(name, GARDEN_NAME_MAX_LENGTH) ||
    !isNonEmptyIdentifier(slug, GARDEN_SLUG_MAX_LENGTH) ||
    !isApiIdentifier(role) ||
    suspendedFeatureIds === null || aiKeys === null || aiCost === null
  ) return null;
  const garden = { id, name, slug, suspendedFeatureIds, aiKeys, aiCost };
  return isOneOf(GARDEN_ROLES, role) ? { ...garden, role } : readAsMember(garden);
}

export function parseGardenResponse(value: unknown): ParsedGardenResponse | null {
  if (!isRecord(value) || !isNonEmptyIdentifier(value.userId)) return null;
  if (!Array.isArray(value.organizations) || value.organizations.length > GARDEN_LIST_MAX_ITEMS) return null;

  const entries: readonly unknown[] = value.organizations;
  const organizations: GardenSummary[] = [];
  const ids = new Set<string>();
  const slugs = new Set<string>();
  for (const entry of entries) {
    const organization = decodeGardenSummary(entry);
    if (organization === null || ids.has(organization.id) || slugs.has(organization.slug)) return null;
    ids.add(organization.id);
    slugs.add(organization.slug);
    organizations.push(organization);
  }
  return { userId: value.userId, organizations };
}

export type GardenRequest = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export async function fetchGardens(
  request: GardenRequest = apiFetch,
  signal?: AbortSignal,
  expectedUserId?: string,
): Promise<GardenFetchResult> {
  if (!isNonEmptyIdentifier(expectedUserId)) return { kind: "identity_unavailable" };

  try {
    const response = await request(GARDENS_PATH, {
      method: "GET",
      credentials: "same-origin",
      ...(signal ? { signal } : {}),
    });
    if (response.status === 404) return { kind: "unconnected" };
    if (response.status === 401) return { kind: "unauthorized" };
    if (!response.ok) return { kind: "failed", message: GARDEN_FETCH_ERROR_MESSAGE };

    const body = await readBoundedJson(response, {
      maxBytes: GARDEN_RESPONSE_MAX_BYTES,
      tooLargeError: "GARDEN_RESPONSE_TOO_LARGE",
      missingBodyError: "GARDEN_RESPONSE_BODY_MISSING",
    });
    const parsed = parseGardenResponse(body);
    if (parsed === null) return { kind: "failed", message: GARDEN_FETCH_ERROR_MESSAGE };
    if (parsed.userId !== expectedUserId) return { kind: "identity_mismatch" };
    return { kind: "ready", userId: parsed.userId, gardens: parsed.organizations };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    return { kind: "failed", message: GARDEN_FETCH_ERROR_MESSAGE };
  }
}

export function createGardenAttemptGuard() {
  let currentAttempt = 0;
  return {
    begin() {
      currentAttempt += 1;
      return currentAttempt;
    },
    invalidate() {
      currentAttempt += 1;
    },
    isCurrent(attempt: number) {
      return attempt === currentAttempt;
    },
  };
}

export function chooseGardenId(
  gardens: readonly GardenSummary[],
  previousId?: string,
): string | null {
  if (gardens.length === 0) return null;
  if (previousId && gardens.some((garden) => garden.id === previousId)) return previousId;
  return gardens[0]?.id ?? null;
}

export type GardenAccess =
  | Readonly<{ kind: "member"; garden: GardenSummary }>
  | Readonly<{ kind: "rejected"; reason: "forbidden" | "unavailable" | "unauthorized" }>;

export function gardenAccess(result: GardenFetchResult, organizationId: string): GardenAccess {
  switch (result.kind) {
    case "ready": {
      const garden = result.gardens.find((candidate) => candidate.id === organizationId);
      return garden === undefined ? { kind: "rejected", reason: "forbidden" } : { kind: "member", garden };
    }
    case "unconnected":
    case "failed":
    case "identity_unavailable":
      return { kind: "rejected", reason: "unavailable" };
    case "unauthorized":
    case "identity_mismatch":
      return { kind: "rejected", reason: "unauthorized" };
  }
}

export function toGardenState(
  result: GardenFetchResult,
  previousId?: string,
): GardenState {
  switch (result.kind) {
    case "ready": {
      const selectedGardenId = chooseGardenId(result.gardens, previousId);
      return selectedGardenId === null
        ? { kind: "empty" }
        : { kind: "ready", gardens: result.gardens, selectedGardenId };
    }
    case "unconnected":
    case "failed":
      return result;
    case "unauthorized":
      return { kind: "failed", message: "ログインの有効期限が切れました。ログインし直してください。" };
    case "identity_unavailable":
    case "identity_mismatch":
      return { kind: "failed", message: GARDEN_FETCH_ERROR_MESSAGE };
  }
}

export function selectGarden(
  state: GardenState,
  gardenId: string,
): GardenState {
  if (state.kind !== "ready") return state;
  return state.gardens.some((garden) => garden.id === gardenId)
    ? { ...state, selectedGardenId: gardenId }
    : state;
}
