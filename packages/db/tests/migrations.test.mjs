import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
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
const authCli = path.join(packageRoot, "node_modules", ".bin", "auth");

const migrationNames = [
  "0000_audit-logs-base.sql",
  "0001_audit-log-targets.sql",
  "0002_audit-log-constraints.sql",
  "0003_better-auth-organization.sql",
  "0004_email-verification-challenges.sql",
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

test("Better Auth schema matches the official generator output", (t) => {
  const tempRoot = path.join(packageRoot, "tmp");
  mkdirSync(tempRoot, { recursive: true });
  const root = mkdtempSync(path.join(tempRoot, "auth-schema-"));
  const output = path.join(root, "auth-schema.generated.ts");
  t.after(() => rmSync(root, { recursive: true, force: true }));

  run(authCli, [
    "generate",
    "--config",
    "auth-schema.config.ts",
    "--adapter",
    "drizzle",
    "--dialect",
    "sqlite",
    "--output",
    output,
    "--yes",
  ]);

  assert.equal(
    readFileSync(output, "utf8"),
    readFileSync(path.join(packageRoot, "src/auth-schema.generated.ts"), "utf8"),
  );
});

test("Drizzle schema and tracked snapshots have no drift", (t) => {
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

  const physicalSchema = query(
    scenario,
    "PRAGMA table_info(audit_logs); SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = 'audit_logs'; PRAGMA index_info(audit_logs_organization_created_at_idx);",
  );
  assert.deepEqual(
    physicalSchema[0].results.map(({ name }) => name),
    [
      "id",
      "organization_id",
      "actor_user_id",
      "action",
      "target_type",
      "target_id",
      "result",
      "created_at_ms",
    ],
  );
  const createdAt = physicalSchema[0].results.find(
    ({ name }) => name === "created_at_ms",
  );
  assert.equal(createdAt.type, "INTEGER");
  assert.equal(createdAt.notnull, 1);

  const createTableSql = physicalSchema[1].results[0].sql;
  assert.match(createTableSql, /audit_logs_organization_id_nonempty/u);
  assert.match(
    createTableSql,
    /typeof\("audit_logs"\."created_at_ms"\) = 'integer'/u,
  );
  assert.match(createTableSql, /"target_type" IS NOT NULL/u);
  assert.match(createTableSql, /"target_id" IS NOT NULL/u);
  assert.deepEqual(
    physicalSchema[2].results.map(({ name }) => name),
    ["organization_id", "created_at_ms"],
  );

  const reapplied = applyMigrations(scenario);
  assert.match(`${reapplied.stdout}\n${reapplied.stderr}`, /No migrations to apply/u);
  const history = query(scenario, "SELECT COUNT(*) AS count FROM d1_migrations;");
  assert.equal(history[0].results[0].count, migrationNames.length);
});

for (const [label, existingMigrationNames] of [
  ["base audit-log migration", migrationNames.slice(0, 1)],
  ["pre-auth audit-log migrations", migrationNames.slice(0, 3)],
]) {
  test(`a database at the ${label} upgrades without losing data`, (t) => {
    const scenario = createScenario(t, existingMigrationNames);
    applyMigrations(scenario);
    executeSql(
      scenario,
      "INSERT INTO audit_logs (id, organization_id, action, created_at_ms) VALUES ('legacy', 'org-1', 'created', 1);",
    );

    for (const name of migrationNames.slice(existingMigrationNames.length)) {
      copyFileSync(
        path.join(trackedMigrations, name),
        path.join(scenario.migrations, name),
      );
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
}

test("Better Auth and Organization foreign keys are enforced", (t) => {
  const scenario = createScenario(t);
  applyMigrations(scenario);

  const foreignKeys = query(
    scenario,
    "PRAGMA foreign_key_list(account); PRAGMA foreign_key_list(session); PRAGMA foreign_key_list(member); PRAGMA foreign_key_list(invitation);",
  );
  assert.deepEqual(
    foreignKeys.map(({ results }) =>
      results.map(({ from, table, to, on_delete }) => ({
        from,
        table,
        to,
        on_delete,
      })),
    ),
    [
      [{ from: "user_id", table: "user", to: "id", on_delete: "CASCADE" }],
      [{ from: "user_id", table: "user", to: "id", on_delete: "CASCADE" }],
      [
        {
          from: "user_id",
          table: "user",
          to: "id",
          on_delete: "CASCADE",
        },
        {
          from: "organization_id",
          table: "organization",
          to: "id",
          on_delete: "CASCADE",
        },
      ],
      [
        {
          from: "inviter_id",
          table: "user",
          to: "id",
          on_delete: "CASCADE",
        },
        {
          from: "organization_id",
          table: "organization",
          to: "id",
          on_delete: "CASCADE",
        },
      ],
    ],
  );

  for (const statement of [
    "INSERT INTO account (id, account_id, provider_id, user_id, created_at, updated_at) VALUES ('account-1', 'credential-1', 'credential', 'missing-user', 1, 1);",
    "INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('member-1', 'missing-org', 'missing-user', 'member', 1);",
    "INSERT INTO invitation (id, organization_id, email, status, expires_at, created_at, inviter_id) VALUES ('invite-1', 'missing-org', 'member@example.com', 'pending', 2, 1, 'missing-user');",
  ]) {
    const rejected = executeSql(scenario, statement, { allowFailure: true });
    assert.notEqual(rejected.status, 0, statement);
    assert.match(`${rejected.stdout}\n${rejected.stderr}`, /FOREIGN KEY constraint failed/u);
  }

  executeSql(
    scenario,
    "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('user-1', 'Member', 'member@example.com', 1, 1, 1); INSERT INTO organization (id, name, slug, created_at) VALUES ('org-1', 'Kindergarten', 'kindergarten', 1); INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('member-1', 'org-1', 'user-1', 'owner', 1); INSERT INTO session (id, expires_at, token, created_at, updated_at, user_id, active_organization_id) VALUES ('session-1', 2, 'token-1', 1, 1, 'user-1', 'org-1');",
  );
  executeSql(scenario, "DELETE FROM user WHERE id = 'user-1';");
  const cascaded = query(
    scenario,
    "SELECT COUNT(*) AS count FROM member; SELECT COUNT(*) AS count FROM session;",
  );
  assert.equal(cascaded[0].results[0].count, 0);
  assert.equal(cascaded[1].results[0].count, 0);
});

test("a database at the Better Auth migration upgrades without losing users", (t) => {
  const scenario = createScenario(t, migrationNames.slice(0, 4));
  applyMigrations(scenario);
  executeSql(
    scenario,
    "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('upgrade-user', 'Upgrade', 'upgrade@example.test', 0, 1, 1);",
  );
  copyFileSync(
    path.join(trackedMigrations, migrationNames[4]),
    path.join(scenario.migrations, migrationNames[4]),
  );
  applyMigrations(scenario);

  const upgraded = query(
    scenario,
    "SELECT id, email, email_verified FROM user WHERE id = 'upgrade-user'; SELECT COUNT(*) AS count FROM email_verification_challenges;",
  );
  assert.deepEqual(upgraded[0].results, [
    {
      id: "upgrade-user",
      email: "upgrade@example.test",
      email_verified: 0,
    },
  ]);
  assert.equal(upgraded[1].results[0].count, 0);
});

test("Better Auth unique identifiers reject duplicates", (t) => {
  const scenario = createScenario(t);
  applyMigrations(scenario);
  executeSql(
    scenario,
    "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('user-1', 'One', 'member@example.com', 1, 1, 1); INSERT INTO organization (id, name, slug, created_at) VALUES ('org-1', 'One', 'kindergarten', 1); INSERT INTO session (id, expires_at, token, created_at, updated_at, user_id) VALUES ('session-1', 2, 'token-1', 1, 1, 'user-1');",
  );

  for (const statement of [
    "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('user-2', 'Two', 'member@example.com', 1, 1, 1);",
    "INSERT INTO organization (id, name, slug, created_at) VALUES ('org-2', 'Two', 'kindergarten', 1);",
    "INSERT INTO session (id, expires_at, token, created_at, updated_at, user_id) VALUES ('session-2', 2, 'token-1', 1, 1, 'user-1');",
  ]) {
    const rejected = executeSql(scenario, statement, { allowFailure: true });
    assert.notEqual(rejected.status, 0, statement);
    assert.match(`${rejected.stdout}\n${rejected.stderr}`, /UNIQUE constraint failed/u);
  }
});

test("email verification trigger confirms only the bound current user atomically", (t) => {
  const scenario = createScenario(t);
  applyMigrations(scenario);
  executeSql(
    scenario,
    "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('verify-user', 'Verify', 'verify@example.test', 0, 1, 1); INSERT INTO email_verification_challenges (user_id, email, purpose, active_generation, active_token_hash, active_expires_at_ms) VALUES ('verify-user', 'verify@example.test', 'registration_email', 'generation-1', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 9999999999999);",
  );

  executeSql(
    scenario,
    "UPDATE email_verification_challenges SET consumed_at_ms = 2, consumption_id = 'consume-1' WHERE user_id = 'verify-user' AND consumed_at_ms IS NULL;",
  );
  const confirmed = query(
    scenario,
    "SELECT email_verified, updated_at FROM user WHERE id = 'verify-user'; SELECT consumed_at_ms, consumption_id FROM email_verification_challenges WHERE user_id = 'verify-user';",
  );
  assert.deepEqual(confirmed[0].results, [{ email_verified: 1, updated_at: 2 }]);
  assert.deepEqual(confirmed[1].results, [
    { consumed_at_ms: 2, consumption_id: "consume-1" },
  ]);

  executeSql(
    scenario,
    "UPDATE user SET email_verified = 0, updated_at = 3 WHERE id = 'verify-user'; UPDATE email_verification_challenges SET consumed_at_ms = NULL, consumption_id = NULL, email = 'mismatch@example.test' WHERE user_id = 'verify-user';",
  );
  const mismatch = executeSql(
    scenario,
    "UPDATE email_verification_challenges SET consumed_at_ms = 4, consumption_id = 'consume-2' WHERE user_id = 'verify-user' AND consumed_at_ms IS NULL;",
    { allowFailure: true },
  );
  assert.notEqual(mismatch.status, 0);
  assert.match(`${mismatch.stdout}\n${mismatch.stderr}`, /EMAIL_VERIFICATION_USER_MISMATCH/u);
  const rolledBack = query(
    scenario,
    "SELECT email_verified FROM user WHERE id = 'verify-user'; SELECT consumed_at_ms, consumption_id FROM email_verification_challenges WHERE user_id = 'verify-user';",
  );
  assert.deepEqual(rolledBack[0].results, [{ email_verified: 0 }]);
  assert.deepEqual(rolledBack[1].results, [
    { consumed_at_ms: null, consumption_id: null },
  ]);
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
    "INSERT INTO audit_logs (id, organization_id, action, created_at_ms) VALUES ('text-time', 'org-1', 'read', 'not-a-timestamp');",
    "INSERT INTO audit_logs (id, organization_id, action, created_at_ms) VALUES ('decimal-time', 'org-1', 'read', 1.5);",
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
