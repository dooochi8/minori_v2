import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const MIGRATIONS = fileURLToPath(new URL("../../packages/db/drizzle", import.meta.url));

export async function migratedDatabase() {
  const database = new DatabaseSync(":memory:");
  for (const file of (await readdir(MIGRATIONS)).filter((entry) => entry.endsWith(".sql")).sort()) {
    for (const part of (await readFile(path.join(MIGRATIONS, file), "utf8")).split("--> statement-breakpoint")) {
      if (part.trim()) database.exec(part);
    }
  }
  return database;
}
