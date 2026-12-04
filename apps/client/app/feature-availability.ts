import type { Core6FeatureId } from "@minori/contracts";

import { readBoundedJson } from "./bounded-json.js";
import type { GardenState } from "./garden-model.js";

export const FEATURES_PATH = "/api/v1/features";

export type FeatureAvailability =
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "failed" }>
  | Readonly<{ kind: "ready"; available: ReadonlySet<string> }>;

export type FeatureAvailabilityResult =
  | Readonly<{ kind: "unauthorized" }>
  | Exclude<FeatureAvailability, { kind: "loading" }>;

type FeatureRequest = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

const limits = { maxBytes: 16 * 1024, tooLargeError: "FEATURES_RESPONSE_TOO_LARGE", missingBodyError: "FEATURES_RESPONSE_MISSING" };
const MAX_FEATURES = 20;
const identifier = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u.test(value);

function parseFeatures(body: unknown): ReadonlySet<string> | null {
  if (!Array.isArray(body) || body.length > MAX_FEATURES) return null;
  const seen = new Set<string>();
  const available = new Set<string>();
  const entries: readonly unknown[] = body;
  for (const entry of entries) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry) || !("id" in entry) || !("available" in entry)) return null;
    const { id, available: flag } = entry;
    if (!identifier(id) || typeof flag !== "boolean" || seen.has(id)) return null;
    seen.add(id);
    if (flag) available.add(id);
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

export interface HomeApp {
  readonly id: Core6FeatureId;
  readonly name: string;
  readonly href: string | null;
}

export type HomeAppReadiness = "generatable" | "input_only" | "input_open" | "garden_required" | "coming_soon";

export const HOME_APP_READINESS_LABEL: Readonly<Record<HomeAppReadiness, string>> = {
  generatable: "生成できます",
  input_only: "入力のみ",
  input_open: "入力画面あり",
  garden_required: "園の確認が必要",
  coming_soon: "準備中",
};

export type HomeAiNotice =
  | Readonly<{ kind: "garden_required"; title: string; body: string }>
  | Readonly<{ kind: "status_failed"; title: string; body: string }>
  | Readonly<{ kind: "generation_pending"; title: string; body: string }>;

export interface HomeAppStatus<A extends HomeApp = HomeApp> {
  readonly app: A;
  readonly readiness: HomeAppReadiness;
}

export interface HomeAiStatus<A extends HomeApp = HomeApp> {
  readonly apps: readonly HomeAppStatus<A>[];
  readonly notice: HomeAiNotice | null;
}

const gardenBlocks = (garden: GardenState["kind"]) => garden === "empty" || garden === "unconnected" || garden === "failed";

function appReadiness(app: HomeApp, features: FeatureAvailability, garden: GardenState["kind"]): HomeAppReadiness {
  if (app.href === null) return "coming_soon";
  if (gardenBlocks(garden)) return "garden_required";
  if (features.kind !== "ready") return "input_open";
  if (!features.available.has(app.id)) return "input_only";
  return garden === "ready" ? "generatable" : "input_open";
}

function pendingNotice(statuses: readonly HomeAppStatus[]): HomeAiNotice | null {
  const names = (kind: HomeAppReadiness) => statuses.filter((status) => status.readiness === kind).map((status) => status.app.name);
  const inputOnly = names("input_only");
  const comingSoon = names("coming_soon");
  if (inputOnly.length === 0 && comingSoon.length === 0) return null;
  const sentences = [
    ...(inputOnly.length > 0 ? [`${inputOnly.join("、")}は入力画面を開けますが、まだ結果を生成できません。`] : []),
    ...(comingSoon.length > 0 ? [`${comingSoon.join("、")}は準備中で、まだ開けません。`] : []),
  ];
  const noneGeneratable = statuses.every((status) => status.readiness !== "generatable");
  return {
    kind: "generation_pending",
    title: noneGeneratable ? "AI Appの生成は準備中です" : "生成の準備中のAppがあります",
    body: sentences.join(""),
  };
}

export function homeAiStatus<A extends HomeApp>(apps: readonly A[], features: FeatureAvailability, garden: GardenState["kind"]): HomeAiStatus<A> {
  const statuses = apps.map((app) => ({ app, readiness: appReadiness(app, features, garden) }));
  if (gardenBlocks(garden)) {
    return { apps: statuses, notice: { kind: "garden_required", title: "AI Appを実行できません", body: "所属する園を確認できるまで、どのAppも入力・生成を始められません。" } };
  }
  if (features.kind === "failed") {
    return { apps: statuses, notice: { kind: "status_failed", title: "AI Appの状態を確認できません", body: "生成できるかどうかを取得できませんでした。入力画面のあるAppは開けます。" } };
  }
  if (features.kind === "loading" || garden === "loading") return { apps: statuses, notice: null };
  return { apps: statuses, notice: pendingNotice(statuses) };
}
