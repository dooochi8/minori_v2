export { createDatabase } from "./client.js";
export { auditLogs } from "./schema.js";

export interface ServerBindings {
  DB: D1Database;
  AUTH_SECRET: string;
}

export function assertServerBindings(
  bindings: ServerBindings,
): asserts bindings is ServerBindings {
  if (!bindings.DB || !bindings.AUTH_SECRET) {
    throw new Error("Required server bindings are missing");
  }
}
