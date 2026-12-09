import { readFile, readdir } from "node:fs/promises";

import { Miniflare } from "miniflare";

export async function createMigratedLocalStorage(t, namePrefix) {
  const name = `${namePrefix}-${crypto.randomUUID()}`;
  const miniflare = new Miniflare({
    workers: [{
      config: {
        name,
        type: "worker",
        compatibilityDate: "2026-09-22",
        compatibilityFlags: ["nodejs_compat"],
        manifest: {
          mainModule: "index.js",
          modulesRoot: process.cwd(),
          modules: { "index.js": { type: "esm", contents: "export default { fetch() { return new Response('ok') } }" } },
        },
        env: { DB: { type: "d1", name }, FILES: { type: "r2", name } },
      },
    }],
  });
  t.after(() => miniflare.dispose());
  const database = await miniflare.getD1Database("DB");
  const bucket = await miniflare.getR2Bucket("FILES");
  const migrationDirectory = new URL("../../../../packages/db/drizzle/", import.meta.url);
  for (const file of (await readdir(migrationDirectory)).filter((entry) => entry.endsWith(".sql")).sort()) {
    const migration = await readFile(new URL(file, migrationDirectory), "utf8");
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim()) await database.prepare(statement).run();
    }
  }
  return { database, bucket };
}
