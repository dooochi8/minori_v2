import type { HealthResponse } from "@minori/contracts";
import { formatServiceStatus } from "@minori/features";

export function renderClientStatus(status: HealthResponse): string {
  return formatServiceStatus(status);
}
