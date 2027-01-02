import type { TextFeatureId } from "@minori/contracts";

export function aiRunHistoryPath(organizationId: string): string {
  return `/runs?organizationId=${encodeURIComponent(organizationId)}`;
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
