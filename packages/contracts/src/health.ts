import { hasExactKeys, isRecord } from "./record.js";

export const HEALTH_CONTRACT_VERSION = 2 as const;

export const HEALTH_DEPENDENCIES = ["database", "files"] as const;

export type HealthDependency = (typeof HEALTH_DEPENDENCIES)[number];

export const HEALTH_CHECK_STATES = ["ok", "unreachable"] as const;

export type HealthCheckState = (typeof HEALTH_CHECK_STATES)[number];

export type HealthChecks = Readonly<Record<HealthDependency, HealthCheckState>>;

export type HealthStatus = "ok" | "unavailable";

export interface HealthResponse {
  readonly service: "api";
  readonly status: HealthStatus;
  readonly version: typeof HEALTH_CONTRACT_VERSION;
  readonly checks: HealthChecks;
}

const HEALTH_RESPONSE_KEYS = ["service", "status", "version", "checks"] as const;

function healthStatusOf(checks: HealthChecks): HealthStatus {
  return HEALTH_DEPENDENCIES.every((dependency) => checks[dependency] === "ok") ? "ok" : "unavailable";
}

export function createHealthResponse(checks: HealthChecks): HealthResponse {
  return {
    service: "api",
    status: healthStatusOf(checks),
    version: HEALTH_CONTRACT_VERSION,
    checks,
  };
}

function isHealthCheckState(value: unknown): value is HealthCheckState {
  return HEALTH_CHECK_STATES.some((state) => state === value);
}

function isHealthChecks(value: unknown): value is HealthChecks {
  return isRecord(value)
    && hasExactKeys(value, HEALTH_DEPENDENCIES)
    && HEALTH_DEPENDENCIES.every((dependency) => isHealthCheckState(value[dependency]));
}

export function isHealthResponse(value: unknown): value is HealthResponse {
  if (!isRecord(value) || !hasExactKeys(value, HEALTH_RESPONSE_KEYS)) return false;
  const { checks } = value;
  return value.service === "api"
    && value.version === HEALTH_CONTRACT_VERSION
    && isHealthChecks(checks)
    && value.status === healthStatusOf(checks);
}
