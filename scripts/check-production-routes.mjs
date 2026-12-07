#!/usr/bin/env node

import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { clientAppDirectory, parseRoutes, repositoryRoot, routesFile } from "./feature-map.mjs";

export const assetsDirectory = "apps/client/build/client/assets";

export function bundledRouteIds(manifestSource) {
  return [...manifestSource.matchAll(/"id":"([^"]+)"/gu)].map((match) => match[1]);
}

export function productionRouteProblems(routes, routeIds) {
  const bundled = new Set(routeIds);
  return routes.flatMap((route) => {
    const key = route.module.replace(/\.[jt]sx?$/u, "");
    if (route.build === "development" && bundled.has(key)) return [`開発ビルド限定の画面 ${route.id}（${route.path}）が本番ビルドに入っている`];
    if (route.build === "all" && !bundled.has(key)) return [`画面 ${route.id}（${route.path}）が本番ビルドにない`];
    return [];
  });
}

async function main() {
  const routes = parseRoutes(await readFile(path.join(repositoryRoot, routesFile), "utf8"));
  const manifests = (await readdir(path.join(repositoryRoot, assetsDirectory))).filter((name) => /^manifest-[\w-]+\.js$/u.test(name));
  if (manifests.length !== 1) {
    console.error(`${assetsDirectory} にルートの manifest がちょうど1つない: ${manifests.join("、") || "0件"}。先に react-router build を実行する`);
    process.exit(1);
  }
  const manifest = await readFile(path.join(repositoryRoot, assetsDirectory, manifests[0]), "utf8");
  const problems = productionRouteProblems(routes, bundledRouteIds(manifest));
  if (problems.length > 0) {
    for (const problem of problems) console.error(problem);
    process.exit(1);
  }
  const development = routes.filter((route) => route.build === "development").map((route) => route.path);
  console.log(`本番ビルドの画面: ${routes.length - development.length} 件。開発ビルド限定で外れた画面: ${development.join("、") || "なし"}（${clientAppDirectory}）`);
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
