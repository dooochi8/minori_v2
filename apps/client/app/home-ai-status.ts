import type { Core6FeatureId } from "@minori/contracts";

import type { FeatureAvailability } from "./feature-availability.js";
import type { GardenState } from "./garden-model.js";

export interface HomeApp {
  readonly id: Core6FeatureId;
  readonly name: string;
  readonly href: string | null;
}

export type HomeAppReadiness = "generatable" | "input_only" | "input_open" | "suspended" | "garden_required" | "coming_soon";

export const HOME_APP_READINESS_LABEL: Readonly<Record<HomeAppReadiness, string>> = {
  generatable: "生成できます",
  input_only: "入力のみ",
  input_open: "入力画面あり",
  suspended: "一時停止中",
  garden_required: "園の確認が必要",
  coming_soon: "準備中",
};

export type HomeAiNotice = Readonly<{ kind: "garden_required" | "status_failed" | "generation_pending"; title: string; body: string }>;

export interface HomeAppStatus<A extends HomeApp = HomeApp> {
  readonly app: A;
  readonly readiness: HomeAppReadiness;
}

export interface HomeAiStatus<A extends HomeApp = HomeApp> {
  readonly apps: readonly HomeAppStatus<A>[];
  readonly notice: HomeAiNotice | null;
}

type HomeAiSituation =
  | Readonly<{ kind: "garden_required" }>
  | Readonly<{ kind: "status_failed" }>
  | Readonly<{ kind: "checking" }>
  | Readonly<{ kind: "ready"; available: ReadonlySet<Core6FeatureId> }>;

function situationOf(features: FeatureAvailability, garden: GardenState["kind"]): HomeAiSituation {
  if (garden === "empty" || garden === "unconnected" || garden === "failed") return { kind: "garden_required" };
  if (features.kind === "failed") return { kind: "status_failed" };
  if (features.kind === "loading" || garden === "loading") return { kind: "checking" };
  return { kind: "ready", available: features.available };
}

function readinessOf(app: HomeApp, situation: HomeAiSituation, suspended: ReadonlySet<Core6FeatureId>): HomeAppReadiness {
  if (app.href === null) return "coming_soon";
  if (situation.kind !== "garden_required" && suspended.has(app.id)) return "suspended";
  switch (situation.kind) {
    case "garden_required": return "garden_required";
    case "status_failed":
    case "checking": return "input_open";
    case "ready": return situation.available.has(app.id) ? "generatable" : "input_only";
  }
}

function pendingNotice(statuses: readonly HomeAppStatus[]): HomeAiNotice | null {
  const names = (kind: HomeAppReadiness) => statuses.filter((status) => status.readiness === kind).map((status) => status.app.name);
  const inputOnly = names("input_only");
  const comingSoon = names("coming_soon");
  const suspended = names("suspended");
  if (inputOnly.length === 0 && comingSoon.length === 0 && suspended.length === 0) return null;
  const sentences = [
    ...(suspended.length > 0 ? [`${suspended.join("、")}は、この園では一時的に止めています。`] : []),
    ...(inputOnly.length > 0 ? [`${inputOnly.join("、")}は入力画面を開けますが、まだ結果を生成できません。`] : []),
    ...(comingSoon.length > 0 ? [`${comingSoon.join("、")}は準備中で、まだ開けません。`] : []),
  ];
  const noneGeneratable = statuses.every((status) => status.readiness !== "generatable");
  const onlySuspended = inputOnly.length === 0 && comingSoon.length === 0;
  return {
    kind: "generation_pending",
    title: onlySuspended ? "この園で一時停止中のAppがあります" : noneGeneratable ? "AI Appの生成は準備中です" : "生成の準備中のAppがあります",
    body: sentences.join(""),
  };
}

function noticeOf(situation: HomeAiSituation, statuses: readonly HomeAppStatus[]): HomeAiNotice | null {
  switch (situation.kind) {
    case "garden_required": return { kind: "garden_required", title: "AI Appを実行できません", body: "所属する園を確認できるまで、どのAppも入力・生成を始められません。" };
    case "status_failed": return { kind: "status_failed", title: "AI Appの状態を確認できません", body: "生成できるかどうかを取得できませんでした。入力画面のあるAppは開けます。" };
    case "checking": return null;
    case "ready": return pendingNotice(statuses);
  }
}

export function homeAiStatus<A extends HomeApp>(
  apps: readonly A[],
  features: FeatureAvailability,
  garden: GardenState["kind"],
  suspended: ReadonlySet<Core6FeatureId>,
): HomeAiStatus<A> {
  const situation = situationOf(features, garden);
  const statuses = apps.map((app) => ({ app, readiness: readinessOf(app, situation, suspended) }));
  return { apps: statuses, notice: noticeOf(situation, statuses) };
}
