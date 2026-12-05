export function aiRunDetailPath(runId: string, organizationId: string): string {
  return `/runs/${encodeURIComponent(runId)}?organizationId=${encodeURIComponent(organizationId)}`;
}

export function aiMailSourcePath(runId: string, organizationId: string): string {
  return `/ai/mail?sourceRunId=${encodeURIComponent(runId)}&organizationId=${encodeURIComponent(organizationId)}`;
}
