import type { HealthResponse } from "@minori/contracts";

export function formatServiceStatus(status: HealthResponse): string {
  return `${status.service}:${status.status}`;
}
