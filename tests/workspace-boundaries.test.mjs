import assert from "node:assert/strict";
import test from "node:test";

import {
  assertWorkspaceBoundaries,
  extractModuleSpecifiers,
  findServerDependencyPath,
  loadWorkspacePackages,
  repositoryRootFromModule,
} from "../scripts/workspace-boundaries.mjs";

const repositoryRoot = repositoryRootFromModule(import.meta.url);

test("current workspace keeps client-safe packages away from server packages", async () => {
  const workspacePackages = await loadWorkspacePackages(repositoryRoot);
  await assert.doesNotReject(assertWorkspaceBoundaries(workspacePackages));
});

test("transitive server dependencies are rejected", async () => {
  const workspacePackages = [
    {
      directory: "/workspace/apps/client",
      manifest: {
        name: "@minori/client",
        minori: { environment: "client" },
        dependencies: { "@minori/features": "workspace:*" },
      },
    },
    {
      directory: "/workspace/packages/features",
      manifest: {
        name: "@minori/features",
        minori: { environment: "shared" },
        dependencies: { "@minori/db": "workspace:*" },
      },
    },
    {
      directory: "/workspace/packages/db",
      manifest: {
        name: "@minori/db",
        minori: { environment: "server" },
      },
    },
  ];

  assert.deepEqual(
    findServerDependencyPath(workspacePackages, "@minori/client"),
    ["@minori/client", "@minori/features", "@minori/db"],
  );
  await assert.rejects(
    assertWorkspaceBoundaries(workspacePackages),
    /@minori\/client -> @minori\/features -> @minori\/db/u,
  );
});

test("server-only imports are detected even when undeclared", () => {
  assert.deepEqual(
    extractModuleSpecifiers(`
      import type { ServerBindings } from "@minori/db";
      export { assertServerBindings } from "@minori/db/runtime";
      const lazy = import("@minori/db");
    `),
    ["@minori/db", "@minori/db/runtime", "@minori/db"],
  );
});
