import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dependencyFields = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
];
const allowedEnvironments = new Set(["client", "server", "shared"]);
const ignoredSourceDirectories = new Set([
  ".git",
  ".react-router",
  "build",
  "coverage",
  "dist",
  "node_modules",
]);

async function readPackageDirectories(parentDirectory) {
  const entries = await readdir(parentDirectory, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(parentDirectory, entry.name));
}

export async function loadWorkspacePackages(rootDirectory) {
  const packageDirectories = (
    await Promise.all(
      ["apps", "packages"].map((directory) =>
        readPackageDirectories(path.join(rootDirectory, directory)),
      ),
    )
  ).flat();

  return Promise.all(
    packageDirectories.map(async (directory) => {
      const manifest = JSON.parse(
        await readFile(path.join(directory, "package.json"), "utf8"),
      );
      return { directory, manifest };
    }),
  );
}

function resolveLocalDependency(
  workspacePackage,
  dependencyName,
  specifier,
  workspacePackages,
) {
  const directDependency = workspacePackages.find(
    ({ manifest }) => manifest.name === dependencyName,
  );
  if (directDependency) return directDependency.manifest.name;
  if (typeof specifier !== "string" || !specifier.startsWith("workspace:")) {
    return null;
  }

  const workspaceTarget = specifier.slice("workspace:".length);
  const aliasedDependency = workspacePackages.find(
    ({ manifest }) =>
      workspaceTarget === manifest.name ||
      workspaceTarget.startsWith(`${manifest.name}@`),
  );
  if (aliasedDependency) return aliasedDependency.manifest.name;

  if (workspaceTarget.startsWith(".")) {
    const targetDirectory = path.resolve(
      workspacePackage.directory,
      workspaceTarget,
    );
    const relativeDependency = workspacePackages.find(
      ({ directory }) => path.resolve(directory) === targetDirectory,
    );
    if (relativeDependency) return relativeDependency.manifest.name;
  }

  return null;
}

function localDependencies(workspacePackage, workspacePackages) {
  return dependencyFields.flatMap((field) =>
    Object.entries(workspacePackage.manifest[field] ?? {})
      .map(([name, specifier]) =>
        resolveLocalDependency(
          workspacePackage,
          name,
          specifier,
          workspacePackages,
        ),
      )
      .filter((name) => name !== null),
  );
}

export function findServerDependencyPath(workspacePackages, startName) {
  const packagesByName = new Map(
    workspacePackages.map((workspacePackage) => [
      workspacePackage.manifest.name,
      workspacePackage,
    ]),
  );
  const queue = [[startName]];
  const visited = new Set();

  while (queue.length > 0) {
    const dependencyPath = queue.shift();
    const packageName = dependencyPath.at(-1);
    if (!packageName || visited.has(packageName)) continue;
    visited.add(packageName);

    const workspacePackage = packagesByName.get(packageName);
    if (!workspacePackage) continue;
    if (
      dependencyPath.length > 1 &&
      workspacePackage.manifest.minori?.environment === "server"
    ) {
      return dependencyPath;
    }

    for (const dependency of localDependencies(
      workspacePackage,
      workspacePackages,
    )) {
      queue.push([...dependencyPath, dependency]);
    }
  }

  return null;
}

export function extractModuleSpecifiers(source) {
  const specifiers = [];
  const patterns = [
    /\b(?:from|import)\s*["']([^"']+)["']/gu,
    /\b(?:import|require)\s*\(\s*["']([^"']+)["']\s*\)/gu,
  ];

  for (const pattern of patterns) {
    for (const match of source.matchAll(pattern)) {
      if (match[1]) specifiers.push(match[1]);
    }
  }
  return specifiers;
}

async function listTypeScriptFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = await Promise.all(
    entries.map(async (entry) => {
      const entryPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        return ignoredSourceDirectories.has(entry.name)
          ? []
          : listTypeScriptFiles(entryPath);
      }
      return /\.[cm]?tsx?$/u.test(entry.name) ? [entryPath] : [];
    }),
  );
  return files.flat();
}

function isWithin(candidatePath, parentPath) {
  const relativePath = path.relative(parentPath, candidatePath);
  return (
    relativePath === "" ||
    (!relativePath.startsWith("..") && !path.isAbsolute(relativePath))
  );
}

export async function assertWorkspaceBoundaries(workspacePackages) {
  const names = new Set();
  for (const workspacePackage of workspacePackages) {
    const { name, minori } = workspacePackage.manifest;
    if (!name || names.has(name)) {
      throw new Error(`Workspace package name is missing or duplicated: ${name}`);
    }
    names.add(name);
    if (!allowedEnvironments.has(minori?.environment)) {
      throw new Error(`${name} must declare minori.environment`);
    }
  }

  const nonServerPackages = workspacePackages.filter(
    ({ manifest }) => manifest.minori.environment !== "server",
  );
  for (const workspacePackage of nonServerPackages) {
    const dependencyPath = findServerDependencyPath(
      workspacePackages,
      workspacePackage.manifest.name,
    );
    if (dependencyPath) {
      throw new Error(
        `Client-safe dependency reaches server code: ${dependencyPath.join(" -> ")}`,
      );
    }
  }

  const serverPackages = workspacePackages.filter(
    ({ manifest }) => manifest.minori.environment === "server",
  );
  for (const workspacePackage of nonServerPackages) {
    const sourceFiles = await listTypeScriptFiles(workspacePackage.directory);
    for (const sourceFile of sourceFiles) {
      const source = await readFile(sourceFile, "utf8");
      for (const specifier of extractModuleSpecifiers(source)) {
        const serverPackage = serverPackages.find(({ directory, manifest }) => {
          if (
            specifier === manifest.name ||
            specifier.startsWith(`${manifest.name}/`)
          ) {
            return true;
          }
          if (!specifier.startsWith(".")) return false;
          return isWithin(path.resolve(path.dirname(sourceFile), specifier), directory);
        });
        if (serverPackage) {
          throw new Error(
            `${workspacePackage.manifest.name} imports server package ${serverPackage.manifest.name} in ${path.relative(process.cwd(), sourceFile)}`,
          );
        }
      }
    }
  }
}

export function repositoryRootFromModule(importMetaUrl) {
  return path.resolve(path.dirname(fileURLToPath(importMetaUrl)), "..");
}
