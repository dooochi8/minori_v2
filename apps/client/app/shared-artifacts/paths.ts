export function sharedArtifactPath(shareId: string, organizationId: string): string {
  return `/shared/${encodeURIComponent(shareId)}?organizationId=${encodeURIComponent(organizationId)}`;
}
