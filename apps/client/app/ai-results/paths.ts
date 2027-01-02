import type { TextFeatureId } from "@minori/contracts";

import type { GardenState } from "../garden-model.js";

const AI_RUN_HISTORY_PATH = "/runs";

export function aiRunHistoryPath(organizationId: string | null): string {
  return organizationId === null ? AI_RUN_HISTORY_PATH : `${AI_RUN_HISTORY_PATH}?organizationId=${encodeURIComponent(organizationId)}`;
}

export function shownGardenHistoryPath(state: GardenState): string {
  return aiRunHistoryPath(state.kind === "ready" && state.gardens.length > 1 ? state.selectedGardenId : null);
}

export function aiRunDetailPath(runId: string, organizationId: string): string {
  return `/runs/${encodeURIComponent(runId)}?organizationId=${encodeURIComponent(organizationId)}`;
}

export function aiMailSourcePath(runId: string, organizationId: string): string {
  return `/ai/mail?sourceRunId=${encodeURIComponent(runId)}&organizationId=${encodeURIComponent(organizationId)}`;
}

export function aiComposeRunPath(featureId: TextFeatureId, runId: string, organizationId: string): string {
  return `/ai/${featureId}?runId=${encodeURIComponent(runId)}&organizationId=${encodeURIComponent(organizationId)}`;
}
