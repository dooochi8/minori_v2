export const GARDENS_PATH = "/api/v1/organizations";

export const GARDEN_ROLES = ["owner", "admin", "member"] as const;
export type GardenRole = (typeof GARDEN_ROLES)[number];

export interface GardenSummary {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly role: GardenRole;
}

export type GardenFetchResult =
  | Readonly<{ kind: "unconnected" }>
  | Readonly<{ kind: "unauthorized" }>
  | Readonly<{ kind: "failed"; message: string }>
  | Readonly<{ kind: "ready"; gardens: readonly GardenSummary[] }>;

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

export const GARDEN_FETCH_ERROR_MESSAGE =
  "園情報を取得できませんでした。時間をおいて再度お試しください。";

function isNonEmptyIdentifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.trim() === value;
}

function isGardenRole(value: unknown): value is GardenRole {
  return typeof value === "string" && GARDEN_ROLES.includes(value as GardenRole);
}

export function isGardenSummary(value: unknown): value is GardenSummary {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<GardenSummary>;
  return (
    isNonEmptyIdentifier(candidate.id) &&
    isNonEmptyIdentifier(candidate.name) &&
    isNonEmptyIdentifier(candidate.slug) &&
    isGardenRole(candidate.role)
  );
}

export function parseGardenResponse(value: unknown): readonly GardenSummary[] | null {
  if (typeof value !== "object" || value === null) return null;
  const organizations = (value as { organizations?: unknown }).organizations;
  if (!Array.isArray(organizations) || !organizations.every(isGardenSummary)) return null;

  const ids = new Set<string>();
  const slugs = new Set<string>();
  for (const organization of organizations) {
    if (ids.has(organization.id) || slugs.has(organization.slug)) return null;
    ids.add(organization.id);
    slugs.add(organization.slug);
  }
  return organizations;
}

export type GardenRequest = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

export async function fetchGardens(
  request: GardenRequest = fetch,
  signal?: AbortSignal,
): Promise<GardenFetchResult> {
  try {
    const response = await request(GARDENS_PATH, {
      method: "GET",
      credentials: "same-origin",
      ...(signal ? { signal } : {}),
    });
    if (response.status === 404) return { kind: "unconnected" };
    if (response.status === 401) return { kind: "unauthorized" };
    if (!response.ok) return { kind: "failed", message: GARDEN_FETCH_ERROR_MESSAGE };

    const body: unknown = await response.json();
    const gardens = parseGardenResponse(body);
    if (gardens === null) return { kind: "failed", message: GARDEN_FETCH_ERROR_MESSAGE };
    return { kind: "ready", gardens };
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

export function toGardenState(
  result: GardenFetchResult,
  previousId?: string,
): GardenState {
  if (result.kind === "ready") {
    const selectedGardenId = chooseGardenId(result.gardens, previousId);
    return selectedGardenId === null
      ? { kind: "empty" }
      : { kind: "ready", gardens: result.gardens, selectedGardenId };
  }
  if (result.kind === "unconnected") return { kind: "unconnected" };
  if (result.kind === "failed") return result;
  if (result.kind === "unauthorized") return { kind: "failed", message: "Sessionの有効期限が切れました。ログインし直してください。" };
  return { kind: "loading" };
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
