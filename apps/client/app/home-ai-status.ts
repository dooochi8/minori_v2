import type { Core6FeatureId } from "@minori/contracts";

import { TERMS_CONSENT_REQUIRED_COPY } from "./consent/required-copy.js";
import type { FeatureAvailability } from "./feature-availability.js";
import { selectedGardenSuspensions, type GardenState } from "./garden-model.js";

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

export type HomeAiNotice = Readonly<{ kind: "garden_required" | "status_failed" | "consent_required" | "generation_pending"; title: string; body: string }>;

export const HOME_AI_NOTICE_TONE: Readonly<Record<HomeAiNotice["kind"], "warn" | "error">> = {
  garden_required: "warn",
  generation_pending: "warn",
  status_failed: "error",
  consent_required: "warn",
};

export type HomeAppAction =
  | Readonly<{ kind: "open"; href: string }>
  | Readonly<{ kind: "closed"; label: "準備中" | "一時停止中" }>;

export function homeAppAction(app: HomeApp, readiness: HomeAppReadiness): HomeAppAction {
  if (app.href === null) return { kind: "closed", label: "準備中" };
  if (readiness === "suspended") return { kind: "closed", label: "一時停止中" };
  return { kind: "open", href: app.href };
}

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
  | Readonly<{ kind: "status_failed" | "consent_required" | "checking"; suspended: ReadonlySet<Core6FeatureId> }>
  | Readonly<{ kind: "ready"; available: ReadonlySet<Core6FeatureId>; suspended: ReadonlySet<Core6FeatureId> }>;

function situationOf(features: FeatureAvailability, garden: GardenState): HomeAiSituation {
  if (garden.kind === "empty" || garden.kind === "unconnected" || garden.kind === "failed") return { kind: "garden_required" };
  const suspended = selectedGardenSuspensions(garden);
  if (features.kind === "failed") return { kind: "status_failed", suspended };
  if (features.kind === "consent_required") return { kind: "consent_required", suspended };
  if (features.kind === "loading" || garden.kind === "loading") return { kind: "checking", suspended };
  return { kind: "ready", available: features.available, suspended };
}

function readinessOf(app: HomeApp, situation: HomeAiSituation): HomeAppReadiness {
  if (app.href === null) return "coming_soon";
  if (situation.kind === "garden_required") return "garden_required";
  if (situation.suspended.has(app.id)) return "suspended";
  switch (situation.kind) {
    case "status_failed":
    case "consent_required":
    case "checking": return "input_open";
    case "ready": return situation.available.has(app.id) ? "generatable" : "input_only";
  }
}

function pendingTitle(statuses: readonly HomeAppStatus[], anySuspended: boolean): string {
  if (anySuspended) return "この園で一時停止中のAppがあります";
  return statuses.every((status) => status.readiness !== "generatable") ? "AI Appの生成は準備中です" : "生成の準備中のAppがあります";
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
  return {
    kind: "generation_pending",
    title: pendingTitle(statuses, suspended.length > 0),
    body: sentences.join(""),
  };
}

function noticeOf(situation: HomeAiSituation, statuses: readonly HomeAppStatus[]): HomeAiNotice | null {
  switch (situation.kind) {
    case "garden_required": return { kind: "garden_required", title: "AI Appを実行できません", body: "所属する園を確認できるまで、どのAppも入力・生成を始められません。" };
    case "status_failed": return { kind: "status_failed", title: "AI Appの状態を確認できません", body: "生成できるかどうかを取得できませんでした。入力画面のあるAppは開けます。" };
    case "consent_required": return { kind: "consent_required", title: TERMS_CONSENT_REQUIRED_COPY.title, body: TERMS_CONSENT_REQUIRED_COPY.hint };
    case "checking": return null;
    case "ready": return pendingNotice(statuses);
  }
}

export function homeAiStatus<A extends HomeApp>(apps: readonly A[], features: FeatureAvailability, garden: GardenState): HomeAiStatus<A> {
  const situation = situationOf(features, garden);
  const statuses = apps.map((app) => ({ app, readiness: readinessOf(app, situation) }));
  return { apps: statuses, notice: noticeOf(situation, statuses) };
}
