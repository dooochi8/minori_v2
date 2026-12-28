import { readFile } from "node:fs/promises";

import { Miniflare } from "miniflare";

export async function startBundledWorker(t, { name, bundle, vars }) {
  const contents = await readFile(new URL(`../../dist/${bundle}`, import.meta.url), "utf8");
  const miniflare = new Miniflare({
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
        },
      },
    }],
  });
  t.after(() => miniflare.dispose());
  return { miniflare, database: await miniflare.getD1Database("DB") };
}
