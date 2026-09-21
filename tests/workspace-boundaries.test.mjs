import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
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

test("workspace aliases cannot hide a server dependency", async () => {
  const workspacePackages = [
    {
      directory: "/workspace/apps/client",
      manifest: {
        name: "@minori/client",
        minori: { environment: "client" },
        dependencies: {
          "@minori/server-alias": "workspace:@minori/db@*",
        },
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
    ["@minori/client", "@minori/db"],
  );
  await assert.rejects(
    assertWorkspaceBoundaries(workspacePackages),
    /@minori\/client -> @minori\/db/u,
  );
});

test("client source outside src cannot import a server package", async (t) => {
  const temporaryRoot = await mkdtemp(
    path.join(os.tmpdir(), "minori-workspace-boundary-"),
  );
  t.after(() => rm(temporaryRoot, { recursive: true, force: true }));

  const clientDirectory = path.join(temporaryRoot, "apps/client");
  const databaseDirectory = path.join(temporaryRoot, "packages/db");
  await Promise.all([
    mkdir(path.join(clientDirectory, "app"), { recursive: true }),
    mkdir(path.join(databaseDirectory, "src"), { recursive: true }),
  ]);
  await Promise.all([
    writeFile(
      path.join(clientDirectory, "app/leak.ts"),
      'import type { ServerBindings } from "@minori/db";\n',
    ),
    writeFile(path.join(databaseDirectory, "src/index.ts"), "export {};\n"),
  ]);

  await assert.rejects(
    assertWorkspaceBoundaries([
      {
        directory: clientDirectory,
        manifest: {
          name: "@minori/client",
          minori: { environment: "client" },
        },
      },
      {
        directory: databaseDirectory,
        manifest: {
          name: "@minori/db",
          minori: { environment: "server" },
        },
      },
    ]),
    /@minori\/client imports server package @minori\/db/u,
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
