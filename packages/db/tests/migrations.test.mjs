import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const trackedMigrations = path.join(packageRoot, "drizzle");
const wrangler = path.join(packageRoot, "node_modules", ".bin", "wrangler");
const drizzleKit = path.join(
  packageRoot,
  "node_modules",
  ".bin",
  "drizzle-kit",
);

const migrationNames = [
  "0000_audit-logs-base.sql",
  "0001_audit-log-targets.sql",
  "0002_audit-log-target-constraint.sql",
];

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: options.cwd ?? packageRoot,
    encoding: "utf8",
    env: {
      ...process.env,
      CI: "true",
      NO_D1_WARNING: "true",
      ...options.env,
    },
  });

  if (!options.allowFailure && result.status !== 0) {
    assert.fail(
      `Command failed (${result.status}): ${command} ${args.join(" ")}\n${result.stdout}\n${result.stderr}`,
    );
  }

  return result;
}

function createScenario(t, names = migrationNames) {
  const root = mkdtempSync(path.join(tmpdir(), "minori-d1-"));
  const migrations = path.join(root, "migrations");
  const state = path.join(root, "state");
  mkdirSync(migrations);
  mkdirSync(state);

  for (const name of names) {
    copyFileSync(path.join(trackedMigrations, name), path.join(migrations, name));
  }

  const config = path.join(root, "wrangler.jsonc");
  writeFileSync(
    config,
    `${JSON.stringify(
      {
        name: "minori-db-test",
        compatibility_date: "2026-09-21",
        d1_databases: [
          {
            binding: "DB",
            database_name: "minori-db-test",
            database_id: "00000000-0000-0000-0000-000000000000",
            migrations_dir: "migrations",
            migrations_table: "d1_migrations",
          },
        ],
      },
      null,
      2,
    )}\n`,
  );

  t.after(() => rmSync(root, { recursive: true, force: true }));
  return { config, migrations, root, state };
}

function runWrangler(scenario, args, options = {}) {
  return run(
    wrangler,
    ["--config", scenario.config, ...args, "--local", "--persist-to", scenario.state],
    { ...options, cwd: scenario.root },
  );
}

function applyMigrations(scenario, options) {
  return runWrangler(scenario, ["d1", "migrations", "apply", "DB"], options);
}

function executeSql(scenario, sql, options = {}) {
  return runWrangler(
    scenario,
    ["d1", "execute", "DB", "--command", sql, "--json"],
    options,
  );
}

function query(scenario, sql) {
  const result = executeSql(scenario, sql);
  return JSON.parse(result.stdout);
}

test("Drizzle schema and tracked migrations have no drift", (t) => {
  const tempRoot = path.join(packageRoot, "tmp");
  mkdirSync(tempRoot, { recursive: true });
  const root = mkdtempSync(path.join(tempRoot, "migration-drift-"));
  const output = path.join(root, "drizzle");
  cpSync(trackedMigrations, output, { recursive: true });
  t.after(() => rmSync(root, { recursive: true, force: true }));

  const before = readdirSync(output, { recursive: true }).sort();
  const relativeOutput = `./${path.relative(packageRoot, output)}`;
  const result = run(
    drizzleKit,
    ["generate", "--config", "drizzle.config.ts"],
    { env: { DRIZZLE_OUT: relativeOutput } },
  );
  const after = readdirSync(output, { recursive: true }).sort();

  assert.match(`${result.stdout}\n${result.stderr}`, /No schema changes/u);
  assert.deepEqual(after, before);
});

test("all migrations apply to an empty database and reapply is a no-op", (t) => {
  const scenario = createScenario(t);
  applyMigrations(scenario);

  const firstRead = query(
    scenario,
    "SELECT name FROM d1_migrations ORDER BY id; SELECT COUNT(*) AS audit_count FROM audit_logs;",
  );
  assert.deepEqual(
    firstRead[0].results.map(({ name }) => name),
    migrationNames,
  );
  assert.equal(firstRead[1].results[0].audit_count, 0);

  const reapplied = applyMigrations(scenario);
  assert.match(`${reapplied.stdout}\n${reapplied.stderr}`, /No migrations to apply/u);
  const history = query(scenario, "SELECT COUNT(*) AS count FROM d1_migrations;");
  assert.equal(history[0].results[0].count, migrationNames.length);
});

test("a database with the base migration upgrades without losing data", (t) => {
  const scenario = createScenario(t, [migrationNames[0]]);
  applyMigrations(scenario);
  executeSql(
    scenario,
    "INSERT INTO audit_logs (id, organization_id, action, created_at_ms) VALUES ('legacy', 'org-1', 'created', 1);",
  );

  for (const name of migrationNames.slice(1)) {
    copyFileSync(path.join(trackedMigrations, name), path.join(scenario.migrations, name));
  }
  applyMigrations(scenario);

  const upgraded = query(
    scenario,
    "SELECT id, organization_id, target_type, target_id FROM audit_logs WHERE id = 'legacy'; SELECT COUNT(*) AS count FROM d1_migrations;",
  );
  assert.deepEqual(upgraded[0].results, [
    {
      id: "legacy",
      organization_id: "org-1",
      target_type: null,
      target_id: null,
    },
  ]);
  assert.equal(upgraded[1].results[0].count, migrationNames.length);
});

test("a failed migration rolls back and can be corrected before retry", (t) => {
  const scenario = createScenario(t, [migrationNames[0]]);
  applyMigrations(scenario);

  const failureName = "0001_failure-probe.sql";
  const failurePath = path.join(scenario.migrations, failureName);
  writeFileSync(
    failurePath,
    "CREATE TABLE recovery_probe (value integer NOT NULL CHECK (value > 0));\nINSERT INTO recovery_probe (value) VALUES (-1);\n",
  );
  const failed = applyMigrations(scenario, { allowFailure: true });
  assert.notEqual(failed.status, 0);
  assert.match(`${failed.stdout}\n${failed.stderr}`, /CHECK constraint failed/u);

  const afterFailure = query(
    scenario,
    "SELECT COUNT(*) AS history_count FROM d1_migrations; SELECT COUNT(*) AS table_count FROM sqlite_master WHERE type = 'table' AND name = 'recovery_probe';",
  );
  assert.equal(afterFailure[0].results[0].history_count, 1);
  assert.equal(afterFailure[1].results[0].table_count, 0);

  writeFileSync(
    failurePath,
    "CREATE TABLE recovery_probe (value integer NOT NULL CHECK (value > 0));\nINSERT INTO recovery_probe (value) VALUES (1);\n",
  );
  applyMigrations(scenario);
  const recovered = query(
    scenario,
    "SELECT value FROM recovery_probe; SELECT name FROM d1_migrations ORDER BY id;",
  );
  assert.deepEqual(recovered[0].results, [{ value: 1 }]);
  assert.equal(recovered[1].results.at(-1).name, failureName);
});

test("SQLite rejects invalid audit log values including one-sided targets", (t) => {
  const scenario = createScenario(t);
  applyMigrations(scenario);
  executeSql(
    scenario,
    "INSERT INTO audit_logs (id, organization_id, action, target_type, target_id, created_at_ms) VALUES ('valid-target', 'org-1', 'read', 'conversation', 'conv-1', 1); INSERT INTO audit_logs (id, organization_id, action, created_at_ms) VALUES ('valid-null', 'org-1', 'read', 2);",
  );

  const invalidStatements = [
    "INSERT INTO audit_logs (id, organization_id, action, created_at_ms) VALUES ('valid-null', 'org-1', 'read', 3);",
    "INSERT INTO audit_logs (id, organization_id, action, created_at_ms) VALUES ('empty-org', '   ', 'read', 3);",
    "INSERT INTO audit_logs (id, organization_id, action, created_at_ms) VALUES ('empty-action', 'org-1', '   ', 3);",
    "INSERT INTO audit_logs (id, organization_id, action, created_at_ms) VALUES ('negative-time', 'org-1', 'read', -1);",
    "INSERT INTO audit_logs (id, organization_id, action, target_type, created_at_ms) VALUES ('type-only', 'org-1', 'read', 'conversation', 3);",
    "INSERT INTO audit_logs (id, organization_id, action, target_id, created_at_ms) VALUES ('id-only', 'org-1', 'read', 'conv-1', 3);",
    "INSERT INTO audit_logs (id, organization_id, action, target_type, target_id, created_at_ms) VALUES ('blank-target', 'org-1', 'read', ' ', ' ', 3);",
  ];

  for (const statement of invalidStatements) {
    const rejected = executeSql(scenario, statement, { allowFailure: true });
    assert.notEqual(rejected.status, 0, statement);
    assert.match(`${rejected.stdout}\n${rejected.stderr}`, /constraint failed/u);
  }

  const rows = query(scenario, "SELECT COUNT(*) AS count FROM audit_logs;");
  assert.equal(rows[0].results[0].count, 2);
});
