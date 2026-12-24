import {
  MAINTENANCE_CODE,
  MAINTENANCE_HEADER,
  MAINTENANCE_HEADER_CLOSED,
  MAINTENANCE_MESSAGE,
  MAINTENANCE_RETRY_AFTER_SECONDS,
} from "@minori/contracts";
import type { MiddlewareHandler } from "hono";

import { errorBody, NO_STORE_HEADERS } from "./auth-http.js";

export type MaintenanceMode = "open" | "closed";

const OPEN_VALUES: ReadonlySet<string> = new Set(["", "off"]);

export const MAINTENANCE_OPEN_PATHS: ReadonlySet<string> = new Set(["/api/health"]);

export function parseMaintenanceMode(value: string | undefined): MaintenanceMode {
  return value === undefined || OPEN_VALUES.has(value) ? "open" : "closed";
}

export function maintenanceGate(): MiddlewareHandler<{ Bindings: CloudflareBindings }> {
  return async (context, next) => {
    if (MAINTENANCE_OPEN_PATHS.has(context.req.path) || parseMaintenanceMode(context.env.MAINTENANCE_MODE) === "open") {
      await next();
      return;
    }
    return context.json(errorBody(MAINTENANCE_CODE, MAINTENANCE_MESSAGE), 503, {
      ...NO_STORE_HEADERS,
      "retry-after": String(MAINTENANCE_RETRY_AFTER_SECONDS),
      [MAINTENANCE_HEADER]: MAINTENANCE_HEADER_CLOSED,
    });
  };
}
