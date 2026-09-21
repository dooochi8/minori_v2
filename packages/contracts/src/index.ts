export const HEALTH_CONTRACT_VERSION = 1 as const;

export interface HealthResponse {
  service: "api";
  status: "ok";
  version: typeof HEALTH_CONTRACT_VERSION;
}

export type ServiceStatus = HealthResponse;

export function createHealthResponse(): HealthResponse {
  return {
    service: "api",
    status: "ok",
    version: HEALTH_CONTRACT_VERSION,
  };
}

export function isHealthResponse(value: unknown): value is HealthResponse {
  if (typeof value !== "object" || value === null) return false;

  const candidate = value as Partial<HealthResponse>;
  return (
    candidate.service === "api" &&
    candidate.status === "ok" &&
    candidate.version === HEALTH_CONTRACT_VERSION
  );
}
