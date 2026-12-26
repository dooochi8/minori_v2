import {
  createHealthResponse,
  type HealthCheckState,
  type HealthDependency,
  type HealthResponse,
} from "@minori/contracts";

import { systemClock } from "../../platform/clock.js";
import { describeError } from "../../platform/failure.js";
import { scheduleAfter } from "../../platform/scheduler.js";

type HealthBindings = Pick<CloudflareBindings, "DB" | "FILES">;

export const HEALTH_PROBE_DEADLINE_MS = 3_000;
export const HEALTH_REUSE_MS = 10_000;

const HEALTH_FILES_PROBE_KEY = "health/probe";

const HEALTH_PROBES: Readonly<Record<HealthDependency, (bindings: HealthBindings) => Promise<unknown>>> = {
  database: (bindings) => bindings.DB.prepare("SELECT 1 AS reachable").first(),
  files: (bindings) => bindings.FILES.head(HEALTH_FILES_PROBE_KEY),
};

class HealthProbeDeadlineError extends Error {
  constructor(deadlineMs: number) {
    super(`no response within ${deadlineMs}ms`);
    this.name = "HealthProbeDeadlineError";
  }
}

function withinDeadline(operation: () => Promise<unknown>, deadlineMs: number): Promise<unknown> {
  let cancel = (): void => {};
  const expired = new Promise<never>((_, reject) => {
    cancel = scheduleAfter(deadlineMs, () => reject(new HealthProbeDeadlineError(deadlineMs)));
  });
  return Promise.race([Promise.resolve().then(operation), expired]).finally(() => cancel());
}

async function probe(dependency: HealthDependency, bindings: HealthBindings, deadlineMs: number): Promise<HealthCheckState> {
  try {
    await withinDeadline(() => HEALTH_PROBES[dependency](bindings), deadlineMs);
    return "ok";
  } catch (error) {
    console.error(JSON.stringify({ event: "health_check_failed", dependency, error: describeError(error) }));
    return "unreachable";
  }
}

export interface HealthCheckerOptions {
  readonly clock?: { epochMs(): number };
  readonly deadlineMs?: number;
  readonly reuseMs?: number;
}

export function createHealthChecker({
  clock = systemClock,
  deadlineMs = HEALTH_PROBE_DEADLINE_MS,
  reuseMs = HEALTH_REUSE_MS,
}: HealthCheckerOptions = {}): (bindings: HealthBindings) => Promise<HealthResponse> {
  const recent = new WeakMap<HealthBindings, { readonly until: number; readonly response: Promise<HealthResponse> }>();
  return (bindings) => {
    const now = clock.epochMs();
    const reusable = recent.get(bindings);
    if (reusable !== undefined && now < reusable.until) return reusable.response;
    const response = Promise.all([probe("database", bindings, deadlineMs), probe("files", bindings, deadlineMs)])
      .then(([database, files]) => createHealthResponse({ database, files }));
    recent.set(bindings, { until: now + reuseMs, response });
    return response;
  };
}
