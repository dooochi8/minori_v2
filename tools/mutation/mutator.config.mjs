import { defineConfig } from "@mizchi/mutator";

export default defineConfig({
  runner: "vitest",
  vitestConfig: "tools/mutation/vitest.config.mjs",
  typecheckTsconfig: "tools/mutation/tsconfig.json",
  include: ["apps/api/src/domain/tenancy/policy.ts"],
  critical: ["apps/api/src/domain/tenancy/policy.ts"],
  reporters: ["text", "json"],
});
