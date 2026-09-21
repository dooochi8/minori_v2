import type { ServiceStatus } from "@minori/contracts";
import { formatServiceStatus } from "@minori/features";

export function renderNativeStatus(status: ServiceStatus): string {
  return formatServiceStatus(status);
}
