import type { TextRunFeatureId } from "@minori/contracts";

export function aiRunDetailPath(runId: string, organizationId: string): string {
  return `/runs/${encodeURIComponent(runId)}?organizationId=${encodeURIComponent(organizationId)}`;
}

export function aiMailSourcePath(runId: string, organizationId: string): string {
  return `/ai/mail?sourceRunId=${encodeURIComponent(runId)}&organizationId=${encodeURIComponent(organizationId)}`;
}

export function aiComposeRunPath(featureId: TextRunFeatureId, runId: string, organizationId: string): string {
  return `/ai/${featureId}?runId=${encodeURIComponent(runId)}&organizationId=${encodeURIComponent(organizationId)}`;
}
