import type { Core6FeatureId } from "@minori/contracts";

import { TERMS_CONSENT_REQUIRED_COPY } from "./consent/required-copy.js";
import type { FeatureAvailability } from "./feature-availability.js";
import { AI_KEY_PROVIDER_NAMES } from "./ai-keys/copy.js";
import { gardenFeatureStop, selectedGarden, type GardenFeatureStop, type GardenState, type GardenSummary } from "./garden-model.js";
import { ROLE_LABELS } from "./role-labels.js";

export interface HomeApp {
  readonly id: Core6FeatureId;
  readonly name: string;
  readonly href: string | null;
}

export type HomeAppReadiness = "generatable" | "input_only" | "input_open" | GardenFeatureStop | "garden_required" | "coming_soon";

export const HOME_APP_READINESS_LABEL: Readonly<Record<HomeAppReadiness, string>> = {
  generatable: "生成できます",
  input_only: "入力のみ",
  input_open: "入力画面あり",
  suspended: "一時停止中",
  ai_key_unavailable: "AIの設定が必要",
  garden_required: "園の確認が必要",
  coming_soon: "準備中",
};

export type HomeAiNotice = Readonly<{ kind: "garden_required" | "status_failed" | "generation_pending" | "ai_key_attention" | "consent_required"; title: string; body: string }>;

export const HOME_AI_NOTICE_TONE: Readonly<Record<HomeAiNotice["kind"], "warn" | "error">> = {
  garden_required: "warn",
  generation_pending: "warn",
  ai_key_attention: "warn",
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
  | Readonly<{ kind: "status_failed" | "consent_required" | "checking"; garden: GardenSummary | undefined }>
  | Readonly<{ kind: "ready"; available: ReadonlySet<Core6FeatureId>; garden: GardenSummary | undefined }>;

function situationOf(features: FeatureAvailability, gardens: GardenState): HomeAiSituation {
  if (gardens.kind === "empty" || gardens.kind === "unconnected" || gardens.kind === "failed") return { kind: "garden_required" };
  const garden = selectedGarden(gardens);
  if (features.kind === "failed") return { kind: "status_failed", garden };
  if (features.kind === "consent_required") return { kind: "consent_required", garden };
  if (features.kind === "loading" || gardens.kind === "loading") return { kind: "checking", garden };
  return { kind: "ready", available: features.available, garden };
}

function readinessOf(app: HomeApp, situation: HomeAiSituation): HomeAppReadiness {
  if (app.href === null) return "coming_soon";
  if (situation.kind === "garden_required") return "garden_required";
  const stop = gardenFeatureStop(situation.garden, app.id);
  if (stop === "suspended") return stop;
  switch (situation.kind) {
    case "status_failed":
    case "consent_required":
    case "checking": return "input_open";
    case "ready": return situation.available.has(app.id) ? stop ?? "generatable" : "input_only";
  }
}

function namesWith(statuses: readonly HomeAppStatus[], readiness: HomeAppReadiness): string | null {
  const names = statuses.filter((status) => status.readiness === readiness).map((status) => status.app.name);
  return names.length === 0 ? null : names.join("、");
}

function pendingTitle(statuses: readonly HomeAppStatus[], garden: GardenSummary | undefined): string {
  if (namesWith(statuses, "suspended") !== null) return "この園で一時停止中のAppがあります";
  if (namesWith(statuses, "ai_key_unavailable") !== null) return "園のAIの設定が必要なAppがあります";
  if (garden !== undefined && garden.aiKeys.failingProviders.length > 0) return "園のAIの設定を確かめてください";
  return statuses.every((status) => status.readiness !== "generatable") ? "AI Appの生成は準備中です" : "生成の準備中のAppがあります";
}

function pendingNotice(statuses: readonly HomeAppStatus[], garden: GardenSummary | undefined): HomeAiNotice | null {
  const canRegister = garden?.role === "owner";
  const suspended = namesWith(statuses, "suspended");
  const keyBlocked = namesWith(statuses, "ai_key_unavailable");
  const failing = garden?.aiKeys.failingProviders ?? [];
  const inputOnly = namesWith(statuses, "input_only");
  const comingSoon = namesWith(statuses, "coming_soon");
  const sentences = [
    suspended === null ? null : `${suspended}は、この園では一時的に止めています。`,
    keyBlocked === null ? null : canRegister
      ? `${keyBlocked}は、園のAPIキーが未登録か要確認のため、まだ結果を生成できません。`
      : `${keyBlocked}は、園のAIの設定が済んでいないため、まだ結果を生成できません。${ROLE_LABELS.owner}に伝えてください。`,
    failing.length === 0 ? null : `${failing.map((provider) => AI_KEY_PROVIDER_NAMES[provider]).join("と")}で、直近に失敗がありました。設定の画面で理由を確かめてください。`,
    inputOnly === null ? null : `${inputOnly}は入力画面を開けますが、まだ結果を生成できません。`,
    comingSoon === null ? null : `${comingSoon}は準備中で、まだ開けません。`,
  ].filter((sentence) => sentence !== null);
  if (sentences.length === 0) return null;
  const needsSettings = canRegister && (keyBlocked !== null || failing.length > 0);
  return {
    kind: needsSettings ? "ai_key_attention" : "generation_pending",
    title: pendingTitle(statuses, garden),
    body: sentences.join(""),
  };
}

function noticeOf(situation: HomeAiSituation, statuses: readonly HomeAppStatus[]): HomeAiNotice | null {
  switch (situation.kind) {
    case "garden_required": return { kind: "garden_required", title: "AI Appを実行できません", body: "所属する園を確認できるまで、どのAppも入力・生成を始められません。" };
    case "status_failed": return { kind: "status_failed", title: "AI Appの状態を確認できません", body: "生成できるかどうかを取得できませんでした。入力画面のあるAppは開けます。" };
    case "consent_required": return { kind: "consent_required", title: TERMS_CONSENT_REQUIRED_COPY.title, body: TERMS_CONSENT_REQUIRED_COPY.hint };
    case "checking": return null;
    case "ready": return pendingNotice(statuses, situation.garden);
  }
}

export function homeAiStatus<A extends HomeApp>(apps: readonly A[], features: FeatureAvailability, garden: GardenState): HomeAiStatus<A> {
  const situation = situationOf(features, garden);
  const statuses = apps.map((app) => ({ app, readiness: readinessOf(app, situation) }));
  return { apps: statuses, notice: noticeOf(situation, statuses) };
}
