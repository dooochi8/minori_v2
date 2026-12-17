import { readFile, readdir } from "node:fs/promises";

const MIGRATIONS = new URL("../../../../packages/db/drizzle/", import.meta.url);

export async function applyAllMigrations(database) {
  for (const name of (await readdir(MIGRATIONS)).filter((value) => value.endsWith(".sql")).sort()) {
    const migration = await readFile(new URL(name, MIGRATIONS), "utf8");
    for (const statement of migration.split("--> statement-breakpoint")) {
      if (statement.trim()) await database.prepare(statement).run();
    }
  }
}
