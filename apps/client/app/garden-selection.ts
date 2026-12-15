import { webStorage } from "./platform/web-storage.js";

export const GARDEN_SELECTION_KEY = "minori.garden-selection.v1";
const MAX_BYTES = 2048;

type Selection = Readonly<{ version: 1; userId: string; gardenId: string }>;
type SelectionStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type StorageAccessor = () => SelectionStorage | null;

function identifier(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 128 && value.trim() === value;
}

function parse(raw: string | null): Selection | null {
  if (raw === null || raw.length > MAX_BYTES || new TextEncoder().encode(raw).byteLength > MAX_BYTES) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
    const candidate = value as Partial<Selection>;
    return Object.keys(value).length === 3 && candidate.version === 1 && identifier(candidate.userId) && identifier(candidate.gardenId)
      ? { version: 1, userId: candidate.userId, gardenId: candidate.gardenId }
      : null;
  } catch {
    return null;
  }
}

export function createGardenSelectionStore(access: StorageAccessor = () =>
  typeof window === "undefined" ? null : webStorage("session"),
) {
  let memory: Selection | null = null;
  let activeUserId: string | undefined;
  let generation = 0;
  // A failed remove must not resurrect the candidate during this document's login.
  const discardedUserIds = new Set<string>();
  let discardAll = false;

  function stored(includeDiscarded = false): Selection | null | undefined {
    try {
      const storage = access();
      if (!storage) return undefined;
      const candidate = parse(storage.getItem(GARDEN_SELECTION_KEY));
      return !includeDiscarded && (discardAll || (candidate && discardedUserIds.has(candidate.userId))) ? null : candidate;
    } catch { return undefined; }
  }

  function removeStored(userId: string | null): "removed" | "unavailable" {
    const candidate = stored(true);
    if (candidate && userId !== null && candidate.userId !== userId) return "removed";
    if (candidate === undefined && userId !== null && activeUserId !== userId) return "unavailable";
    try {
      const storage = access();
      if (!storage) return "unavailable";
      storage.removeItem(GARDEN_SELECTION_KEY);
      discardedUserIds.clear();
      discardAll = false;
      return "removed";
    } catch { return "unavailable"; }
  }

  function forget(userId: string | null): "removed" | "unavailable" {
    const candidate = memory ?? stored();
    if (userId !== null && candidate?.userId !== userId && activeUserId !== undefined && activeUserId !== userId) return "removed";
    if (candidate && userId !== null && candidate.userId !== userId) return "removed";
    memory = null;
    if (userId === null) discardAll = true;
    else discardedUserIds.add(userId);
    return removeStored(userId);
  }

  function clear(userId: string | null): "removed" | "unavailable" {
    const result = forget(userId);
    if (userId === null || activeUserId === undefined || activeUserId === userId) {
      generation += 1;
      activeUserId = undefined;
    }
    return result;
  }

  return {
    generation: () => generation,
    read(userId: string): string | undefined {
      if (!identifier(userId) || (activeUserId !== undefined && activeUserId !== userId)) return undefined;
      const candidate = memory ?? stored();
      return candidate?.userId === userId ? candidate.gardenId : undefined;
    },
    write(userId: string, gardenId: string): "stored" | "memory_only" | "invalid" {
      if (!identifier(userId) || !identifier(gardenId) || (activeUserId !== undefined && activeUserId !== userId)) return "invalid";
      memory = { version: 1, userId, gardenId };
      try {
        const storage = access();
        if (!storage) return "memory_only";
        storage.setItem(GARDEN_SELECTION_KEY, JSON.stringify(memory));
        discardedUserIds.clear();
        discardAll = false;
        return "stored";
      } catch { return "memory_only"; }
    },
    activate(userId: string): void {
      if (!identifier(userId)) return;
      const candidate = memory ?? stored();
      if (discardAll || discardedUserIds.has(userId)) removeStored(userId);
      if (activeUserId !== undefined && activeUserId !== userId) clear(activeUserId);
      if (candidate && candidate.userId !== userId) clear(candidate.userId);
      activeUserId = userId;
    },
    forget,
    clear,
  };
}

export const gardenSelection = createGardenSelectionStore();
