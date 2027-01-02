import assert from "node:assert/strict";

import { buildAiWorkerRuntime, parseAiWorkerConfig } from "../../dist/transport/ai-runs/worker-runtime.js";

export function configuredAiWorkerRuntime(env) {
  const config = parseAiWorkerConfig(env);
  assert.equal(config.kind, "configured");
  return buildAiWorkerRuntime(config);
}
