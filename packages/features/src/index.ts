import type { ServiceStatus } from "@minori/contracts";

export function formatServiceStatus(status: ServiceStatus): string {
  return `${status.service}:${status.status}`;
}
