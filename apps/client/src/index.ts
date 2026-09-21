import type { ServiceStatus } from "@minori/contracts";
import { formatServiceStatus } from "@minori/features";

export function renderClientStatus(status: ServiceStatus): string {
  return formatServiceStatus(status);
}
