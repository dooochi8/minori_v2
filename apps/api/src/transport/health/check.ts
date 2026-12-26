import {
  createHealthResponse,
  type HealthCheckState,
  type HealthDependency,
  type HealthResponse,
} from "@minori/contracts";

import { describeFailure } from "../../domain/retention/conversation-retention.js";

export const HEALTH_FILES_PROBE_KEY = "health/probe";

type HealthBindings = Pick<CloudflareBindings, "DB" | "FILES">;

const HEALTH_PROBES: Readonly<Record<HealthDependency, (bindings: HealthBindings) => Promise<unknown>>> = {
  database: (bindings) => bindings.DB.prepare("SELECT 1 AS reachable").first(),
  files: (bindings) => bindings.FILES.head(HEALTH_FILES_PROBE_KEY),
};

async function probe(dependency: HealthDependency, bindings: HealthBindings): Promise<HealthCheckState> {
  try {
    await HEALTH_PROBES[dependency](bindings);
    return "ok";
  } catch (error) {
    console.error(JSON.stringify({ event: "health_check_failed", dependency, error: describeFailure(error) }));
    return "unreachable";
  }
}

export async function checkHealth(bindings: HealthBindings): Promise<HealthResponse> {
  const [database, files] = await Promise.all([probe("database", bindings), probe("files", bindings)]);
  return createHealthResponse({ database, files });
}
