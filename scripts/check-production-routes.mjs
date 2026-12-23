#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { CliInputError, readInput } from "./cli-input.mjs";
import { parseRoutes, repositoryRoot, routesFile } from "./feature-map.mjs";

export const assetsDirectory = "apps/client/build/client/assets";

const MANIFEST_PREFIX = "window.__reactRouterManifest=";

export function bundledRouteIds(manifestSource) {
  const source = manifestSource.trim();
  if (!source.startsWith(MANIFEST_PREFIX) || !source.endsWith(";")) {
    throw new Error(`ルートの manifest が \`${MANIFEST_PREFIX}{…};\` の形でない`);
  }
  const manifest = JSON.parse(source.slice(MANIFEST_PREFIX.length, -1));
  return Object.keys(manifest.routes ?? {});
}

function routeId(route) {
  return route.module.replace(/\.[jt]sx?$/u, "");
}

export function productionRouteProblems(routes, routeIds) {
  const bundled = new Set(routeIds);
  const known = new Set(["root", ...routes.map(routeId)]);
  const leaked = routes
    .filter((route) => route.availability === "development-only" && bundled.has(routeId(route)))
    .map((route) => `開発ビルド限定の画面 ${route.id}（${route.path}）が本番ビルドに入っている`);
  const missing = routes
    .filter((route) => route.availability === "always" && !bundled.has(routeId(route)))
    .map((route) => `画面 ${route.id}（${route.path}）が本番ビルドにない`);
  const unknown = routeIds
    .filter((id) => !known.has(id))
    .map((id) => `本番ビルドのルート ${id} を ${routesFile} の解析で読めない。route("パス", "モジュール") の形で書く`);
  return [...leaked, ...missing, ...unknown];
}

async function manifestFiles(directory) {
  const assets = await readInput(directory, { kind: "directory" });
  if (assets.status === "unreadable") throw new CliInputError("本番ビルドの assets", assets);
  return assets.status === "found" ? assets.value.map((entry) => entry.name).filter((name) => /^manifest-[\w-]+\.js$/u.test(name)) : [];
}

export async function checkProductionRoutes(root = repositoryRoot) {
  const routes = parseRoutes(await readFile(path.join(root, routesFile), "utf8"));
  const directory = path.join(root, assetsDirectory);
  const manifests = await manifestFiles(directory);
  if (manifests.length !== 1) {
    return { ok: false, lines: [`${assetsDirectory} にルートの manifest がちょうど1つない: ${manifests.join("、") || "0件"}。先に react-router build を実行する`] };
  }
  const problems = productionRouteProblems(routes, bundledRouteIds(await readFile(path.join(directory, manifests[0]), "utf8")));
  if (problems.length > 0) return { ok: false, lines: problems };
  const development = routes.filter((route) => route.availability === "development-only").map((route) => route.path);
  return { ok: true, lines: [`本番ビルドの画面: ${routes.length - development.length} 件。開発ビルド限定で外れた画面: ${development.join("、") || "なし"}`] };
}

async function main() {
  const result = await checkProductionRoutes();
  for (const line of result.lines) (result.ok ? console.log : console.error)(line);
  if (!result.ok) process.exit(1);
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
