import type { ServiceStatus } from "@minori/contracts";
import {
  assertServerBindings,
  type ServerBindings,
} from "@minori/db";

export function createApiBootstrap(bindings: ServerBindings): ServiceStatus {
  assertServerBindings(bindings);

  return {
    service: "api",
    status: "ok",
  };
}
