#!/usr/bin/env node

import {
  assertWorkspaceBoundaries,
  loadWorkspacePackages,
  repositoryRootFromModule,
} from "./workspace-boundaries.mjs";

const repositoryRoot = repositoryRootFromModule(import.meta.url);
const workspacePackages = await loadWorkspacePackages(repositoryRoot);
await assertWorkspaceBoundaries(workspacePackages);

console.log(
  `Workspace boundary check passed for ${workspacePackages.length} packages.`,
);
