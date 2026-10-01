import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { loadDevelopmentConfig, repositoryRoot, validateDevelopmentConfig } from "./cloudflare-dev.mjs";

export function localEvidenceConfig(config, root = repositoryRoot) {
  validateDevelopmentConfig(config);
  const local = structuredClone(config);
  local.$schema = path.join(root, "apps/api/node_modules/wrangler/config-schema.json");
  local.account_id = "00000000000000000000000000000001";
  local.main = path.join(root, "apps/api/src/index.ts");
  local.assets.directory = path.join(root, "apps/client/build/client");
  local.observability.enabled = false;
  local.env.development.vars.AUTH_TRUSTED_ORIGIN = "http://localhost:15173";
  local.env.development.vars.AUTH_EMAIL_DELIVERY = "unavailable";
  const database = local.env.development.d1_databases[0];
  database.database_id = "00000000-0000-4000-8000-000000000001";
  database.migrations_dir = path.join(root, "packages/db/drizzle");
  return local;
}

async function main() {
  const config = localEvidenceConfig(await loadDevelopmentConfig());
  const directory = await mkdtemp(path.join(os.tmpdir(), "minori-browser-evidence-"));
  const configPath = path.join(directory, "wrangler.dev.jsonc");
  const state = path.join(directory, "state");
  let child;
  let stopped = false;
  const stop = () => { stopped = true; child?.kill("SIGTERM"); };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  const run = async (args) => {
    if (stopped) return 1;
    child = spawn("pnpm", ["--filter", "@minori/api", "exec", "wrangler", ...args], {
      cwd: repositoryRoot,
      stdio: ["ignore", "inherit", "inherit"],
      env: { ...process.env, CI: "true", WRANGLER_SEND_METRICS: "false", CLOUDFLARE_ACCOUNT_ID: config.account_id },
    });
    return new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("exit", (code) => resolve(code ?? (stopped ? 0 : 1)));
    });
  };
  try {
    await writeFile(configPath, JSON.stringify(config, null, 2) + "\n");
    // This fresh, disposable signing secret is neither a production credential nor an uploaded artifact.
    await writeFile(path.join(directory, ".dev.vars.development"), `AUTH_SECRET=${randomBytes(32).toString("hex")}\n`, { mode: 0o600 });
    const options = ["--config", configPath, "--env", "development", "--local", "--persist-to", state];
    const migrated = await run(["d1", "migrations", "apply", "minori-v2-dev", ...options]);
    if (migrated !== 0 || stopped) { process.exitCode = migrated; return; }
    process.exitCode = await run(["dev", ...options, "--ip", "127.0.0.1", "--port", "18787", "--log-level", "warn"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
    process.off("SIGTERM", stop);
    process.off("SIGINT", stop);
  }
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
