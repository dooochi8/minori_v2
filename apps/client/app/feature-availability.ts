import { CORE6_FEATURE_IDS, type Core6FeatureId } from "@minori/contracts";

import { isApiIdentifier } from "./api-identifier.js";
import { readBoundedJson } from "./bounded-json.js";

const FEATURES_PATH = "/api/v1/features";

export type FeatureAvailability =
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "failed" }>
  | Readonly<{ kind: "ready"; available: ReadonlySet<Core6FeatureId> }>;

export type FeatureAvailabilityResult =
  | Readonly<{ kind: "unauthorized" }>
  | Exclude<FeatureAvailability, { kind: "loading" }>;

type FeatureRequest = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const limits = { maxBytes: 16 * 1024, tooLargeError: "FEATURES_RESPONSE_TOO_LARGE", missingBodyError: "FEATURES_RESPONSE_MISSING" };
const MAX_FEATURES = 20;
const CORE6_IDS: ReadonlySet<string> = new Set(CORE6_FEATURE_IDS);
const isCore6FeatureId = (id: string): id is Core6FeatureId => CORE6_IDS.has(id);

function parseFeatures(body: unknown): ReadonlySet<Core6FeatureId> | null {
  if (!Array.isArray(body) || body.length > MAX_FEATURES) return null;
  const entries: readonly unknown[] = body;
  const seen = new Set<string>();
  const available = new Set<Core6FeatureId>();
  for (const entry of entries) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry) || !("id" in entry) || !("available" in entry)) return null;
    const { id, available: flag } = entry;
    if (!isApiIdentifier(id) || typeof flag !== "boolean" || seen.has(id)) return null;
    seen.add(id);
    if (flag && isCore6FeatureId(id)) available.add(id);
  }
  return available;
}

export async function fetchFeatureAvailability(request: FeatureRequest, signal?: AbortSignal): Promise<FeatureAvailabilityResult> {
  try {
    const response = await request(FEATURES_PATH, { credentials: "same-origin", ...(signal ? { signal } : {}) });
    if (response.status === 401) return { kind: "unauthorized" };
    if (!response.ok) return { kind: "failed" };
    const available = parseFeatures(await readBoundedJson(response, limits));
    return available === null ? { kind: "failed" } : { kind: "ready", available };
  } catch (error) {
    if (signal?.aborted) throw error;
    return { kind: "failed" };
  }
}
