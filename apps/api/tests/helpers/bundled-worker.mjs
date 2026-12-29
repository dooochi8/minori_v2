import { readFile } from "node:fs/promises";

import { Miniflare } from "miniflare";

export async function startBundledWorker(t, { name, bundle, vars, bindings = {}, durableObjects = {}, resourcePersistencePath }) {
  const contents = await readFile(new URL(`../../dist/${bundle}`, import.meta.url), "utf8");
  const miniflare = new Miniflare({
    ...(resourcePersistencePath === undefined ? {} : { resourcePersistencePath }),
    workers: [{
      config: {
        name,
        type: "worker",
        compatibilityDate: "2026-09-21",
        compatibilityFlags: ["nodejs_compat"],
        manifest: {
          mainModule: "index.js",
          modulesRoot: process.cwd(),
          modules: { "index.js": { type: "esm", contents } },
        },
        env: {
          DB: { type: "d1", name },
          ...Object.fromEntries(Object.entries(vars).map(([key, value]) => [key, { type: "text", value }])),
          ...bindings,
          ...Object.fromEntries(Object.entries(durableObjects).map(([binding, exportName]) => [binding, { type: "durable-object", worker: name, exportName }])),
        },
        exports: Object.fromEntries(Object.values(durableObjects).map((exportName) => [exportName, { type: "durable-object", storage: "sqlite" }])),
      },
    }],
  });
  t.after(() => miniflare.dispose());
  return { miniflare, database: await miniflare.getD1Database("DB") };
}
