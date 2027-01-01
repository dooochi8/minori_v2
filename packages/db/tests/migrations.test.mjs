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
import test, { after as afterAll } from "node:test";

import { getPlatformProxy, unstable_splitSqlQuery } from "wrangler";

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
const migratedStates = new Map();
const migratedStatesRoot = mkdtempSync(path.join(tmpdir(), "minori-d1-migrated-"));
afterAll(() => rmSync(migratedStatesRoot, { recursive: true, force: true }));

const migrationNames = [
  "0000_audit-logs-base.sql",
  "0001_audit-log-targets.sql",
  "0002_audit-log-constraints.sql",
  "0003_better-auth-organization.sql",
  "0004_email-verification-challenges.sql",
  "0005_quick_wallflower.sql",
  "0006_rich_nehzno.sql",
  "0007_rich_sharon_carter.sql",
  "0008_auth-email-rate-limits.sql",
  "0009_magenta_adam_destine.sql",
  "0010_classy_shiva.sql",
  "0011_goofy_wrecker.sql",
  "0012_grey_exiles.sql",
  "0013_motionless_gladiator.sql",
  "0014_easy_ted_forrester.sql",
  "0015_salty_jean_grey.sql",
  "0016_classy_shotgun.sql",
  "0017_image_artifacts.sql",
  "0018_fair_dexter_bennett.sql",
  "0019_easy_phantom_reporter.sql",
  "0020_omniscient_misty_knight.sql",
  "0021_furry_giant_girl.sql",
  "0022_consent-records.sql",
  "0023_organization-retention-policies.sql",
  "0024_export-jobs.sql",
  "0025_two-factor.sql",
  "0026_platform-operators.sql",
  "0027_user-preferences.sql",
  "0028_ai-run-history-preferences.sql",
  "0029_organization-applications.sql",
  "0030_organization-feature-suspensions.sql",
  "0031_geki-drafts.sql",
  "0032_feedback-submissions.sql",
  "0033_account-deletion.sql",
  "0034_external-ai-consent.sql",
  "0035_artifact-usage-events.sql",
  "0036_organization-quota-grants.sql",
  "0037_client-error-counts.sql",
  "0038_client-error-report-limits.sql",
  "0039_organization-ai-credentials.sql",
  "0040_ai-key-permission-check.sql",
  "0041_organization-cost-lines.sql",
  "0042_seven-app-features.sql",
  "0043_support-access-grants.sql",
  "0044_support-grant-reason-retention.sql",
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

function prepareScenario(root, names) {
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

  return { config, migrations, root, state, platform: null };
}

async function applyMigrations(scenario, options) {
  await closeDatabase(scenario);
  return run(
    wrangler,
    ["--config", scenario.config, "d1", "migrations", "apply", "DB", "--local", "--persist-to", scenario.state],
    { ...options, cwd: scenario.root },
  );
}

async function migratedState(count) {
  const ready = migratedStates.get(count);
  if (ready) return ready;
  const base = Math.max(0, ...[...migratedStates.keys()].filter((candidate) => candidate < count));
  const scenario = prepareScenario(mkdtempSync(path.join(migratedStatesRoot, `${count}-`)), migrationNames.slice(0, count));
  if (base > 0) cpSync(migratedStates.get(base), scenario.state, { recursive: true });
  await applyMigrations(scenario);
  migratedStates.set(count, scenario.state);
  return scenario.state;
}

async function createMigratedScenario(t, count = migrationNames.length) {
  const scenario = prepareScenario(mkdtempSync(path.join(tmpdir(), "minori-d1-")), migrationNames.slice(0, count));
  t.after(async () => {
    await closeDatabase(scenario);
    rmSync(scenario.root, { recursive: true, force: true });
  });
  cpSync(await migratedState(count), scenario.state, { recursive: true });
  return scenario;
}

async function executeSql(scenario, sql) {
  scenario.platform ??= await getPlatformProxy({
    configPath: scenario.config,
    persist: { path: path.join(scenario.state, "v3") },
    remoteBindings: false,
  });
  const database = scenario.platform.env.DB;
  return database.batch(unstable_splitSqlQuery(sql).map((statement) => database.prepare(statement)));
}

async function closeDatabase(scenario) {
  await scenario.platform?.dispose();
  scenario.platform = null;
}

async function assertRejected(scenario, sql, reason) {
  await assert.rejects(executeSql(scenario, sql), reason, sql);
}

function insertRunSql(id, featureId, createdAt) {
  return `INSERT INTO ai_runs (id, organization_id, user_id, feature_id, parent_run_id, operation, idempotency_key, payload_fingerprint, status, settlement_status, result_reference, created_at, updated_at, version) VALUES ('${id}', 'org-1', 'user-1', '${featureId}', NULL, 'generate', 'key-${id}', 'fingerprint-${id}', 'succeeded', 'not_started', 'result-${id}', '${createdAt}', '${createdAt}', 1);`;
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

test("migrations after 0043 never toggle foreign_keys, which D1 ignores while it still cascades into child tables", () => {
  const toggling = migrationNames.filter((name) => name > "0044" && /PRAGMA\s+foreign_keys/iu.test(readFileSync(path.join(trackedMigrations, name), "utf8")));
  assert.deepEqual(toggling, [], "drizzle-kit が書いた PRAGMA foreign_keys を消し、子の表を退避して戻す（docs/database.md）");
});

test("all migrations apply to an empty database and reapply is a no-op", async (t) => {
  const scenario = await createMigratedScenario(t);

  const firstRead = await executeSql(
    scenario,
    "SELECT name FROM d1_migrations ORDER BY id; SELECT COUNT(*) AS audit_count FROM audit_logs;",
  );
  assert.deepEqual(
    firstRead[0].results.map(({ name }) => name),
    migrationNames,
  );
  assert.equal(firstRead[1].results[0].audit_count, 0);

  const physicalSchema = await executeSql(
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

  const reapplied = await applyMigrations(scenario);
  assert.match(`${reapplied.stdout}\n${reapplied.stderr}`, /No migrations to apply/u);
  const history = await executeSql(scenario, "SELECT COUNT(*) AS count FROM d1_migrations;");
  assert.equal(history[0].results[0].count, migrationNames.length);
});

test("text draft and share lookups by result reference use an index", async (t) => {
  const scenario = await createMigratedScenario(t);
  const plan = await executeSql(
    scenario,
    "EXPLAIN QUERY PLAN SELECT rr.content FROM ai_run_results rr JOIN ai_runs r ON r.id = rr.run_id WHERE rr.result_reference = 'artifact-1' AND rr.user_id = 'user-1' AND r.user_id = rr.user_id;",
  );
  const details = plan[0].results.map(({ detail }) => detail);
  assert.ok(
    details.some((detail) => /SEARCH rr USING INDEX ai_run_results_result_reference_idx/u.test(detail)),
    details.join("\n"),
  );
});

for (const [label, existingMigrationNames] of [
  ["base audit-log migration", migrationNames.slice(0, 1)],
  ["pre-auth audit-log migrations", migrationNames.slice(0, 3)],
]) {
  test(`a database at the ${label} upgrades without losing data`, async (t) => {
    const scenario = await createMigratedScenario(t, existingMigrationNames.length);
    await executeSql(
      scenario,
      "INSERT INTO audit_logs (id, organization_id, action, created_at_ms) VALUES ('legacy', 'org-1', 'created', 1);",
    );

    for (const name of migrationNames.slice(existingMigrationNames.length)) {
      copyFileSync(
        path.join(trackedMigrations, name),
        path.join(scenario.migrations, name),
      );
    }
    await applyMigrations(scenario);

    const upgraded = await executeSql(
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

test("Better Auth and Organization foreign keys are enforced", async (t) => {
  const scenario = await createMigratedScenario(t);

  const foreignKeys = await executeSql(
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
    await assertRejected(scenario, statement, /FOREIGN KEY constraint failed/u);
  }

  await executeSql(
    scenario,
    "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('user-1', 'Member', 'member@example.com', 1, 1, 1); INSERT INTO organization (id, name, slug, created_at) VALUES ('org-1', 'Kindergarten', 'kindergarten', 1); INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('member-1', 'org-1', 'user-1', 'owner', 1); INSERT INTO session (id, expires_at, token, created_at, updated_at, user_id, active_organization_id) VALUES ('session-1', 2, 'token-1', 1, 1, 'user-1', 'org-1');",
  );
  await executeSql(scenario, "DELETE FROM user WHERE id = 'user-1';");
  const cascaded = await executeSql(
    scenario,
    "SELECT COUNT(*) AS count FROM member; SELECT COUNT(*) AS count FROM session;",
  );
  assert.equal(cascaded[0].results[0].count, 0);
  assert.equal(cascaded[1].results[0].count, 0);
});

test("a database at the Better Auth migration upgrades without losing users", async (t) => {
  const scenario = await createMigratedScenario(t, 4);
  await executeSql(
    scenario,
    "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('upgrade-user', 'Upgrade', 'upgrade@example.test', 0, 1, 1);",
  );
  copyFileSync(
    path.join(trackedMigrations, migrationNames[4]),
    path.join(scenario.migrations, migrationNames[4]),
  );
  await applyMigrations(scenario);

  const upgraded = await executeSql(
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

test("Better Auth unique identifiers reject duplicates", async (t) => {
  const scenario = await createMigratedScenario(t);
  await executeSql(
    scenario,
    "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('user-1', 'One', 'member@example.com', 1, 1, 1); INSERT INTO organization (id, name, slug, created_at) VALUES ('org-1', 'One', 'kindergarten', 1); INSERT INTO session (id, expires_at, token, created_at, updated_at, user_id) VALUES ('session-1', 2, 'token-1', 1, 1, 'user-1');",
  );

  for (const statement of [
    "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('user-2', 'Two', 'member@example.com', 1, 1, 1);",
    "INSERT INTO organization (id, name, slug, created_at) VALUES ('org-2', 'Two', 'kindergarten', 1);",
    "INSERT INTO session (id, expires_at, token, created_at, updated_at, user_id) VALUES ('session-2', 2, 'token-1', 1, 1, 'user-1');",
  ]) {
    await assertRejected(scenario, statement, /UNIQUE constraint failed/u);
  }
});

test("email verification trigger confirms only the bound current user atomically", async (t) => {
  const scenario = await createMigratedScenario(t);
  await executeSql(
    scenario,
    "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('verify-user', 'Verify', 'verify@example.test', 0, 1, 1); INSERT INTO email_verification_challenges (user_id, email, purpose, active_generation, active_token_hash, active_expires_at_ms) VALUES ('verify-user', 'verify@example.test', 'registration_email', 'generation-1', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 9999999999999);",
  );

  await executeSql(
    scenario,
    "UPDATE email_verification_challenges SET consumed_at_ms = 2, consumption_id = 'consume-1' WHERE user_id = 'verify-user' AND consumed_at_ms IS NULL;",
  );
  const confirmed = await executeSql(
    scenario,
    "SELECT email_verified, updated_at FROM user WHERE id = 'verify-user'; SELECT consumed_at_ms, consumption_id FROM email_verification_challenges WHERE user_id = 'verify-user';",
  );
  assert.deepEqual(confirmed[0].results, [{ email_verified: 1, updated_at: 2 }]);
  assert.deepEqual(confirmed[1].results, [
    { consumed_at_ms: 2, consumption_id: "consume-1" },
  ]);

  await executeSql(
    scenario,
    "UPDATE user SET email_verified = 0, updated_at = 3 WHERE id = 'verify-user'; UPDATE email_verification_challenges SET consumed_at_ms = NULL, consumption_id = NULL, email = 'mismatch@example.test' WHERE user_id = 'verify-user';",
  );
  await assertRejected(
    scenario,
    "UPDATE email_verification_challenges SET consumed_at_ms = 4, consumption_id = 'consume-2' WHERE user_id = 'verify-user' AND consumed_at_ms IS NULL;",
    /EMAIL_VERIFICATION_USER_MISMATCH/u,
  );
  const rolledBack = await executeSql(
    scenario,
    "SELECT email_verified FROM user WHERE id = 'verify-user'; SELECT consumed_at_ms, consumption_id FROM email_verification_challenges WHERE user_id = 'verify-user';",
  );
  assert.deepEqual(rolledBack[0].results, [{ email_verified: 0 }]);
  assert.deepEqual(rolledBack[1].results, [
    { consumed_at_ms: null, consumption_id: null },
  ]);
});

test("new users get an active lifecycle row without backfilling existing users", async (t) => {
  const scenario = await createMigratedScenario(t, 5);
  await executeSql(
    scenario,
    "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('legacy-user', 'Legacy', 'legacy@example.test', 0, 10, 10);",
  );
  copyFileSync(
    path.join(trackedMigrations, migrationNames[5]),
    path.join(scenario.migrations, migrationNames[5]),
  );
  await applyMigrations(scenario);

  const legacy = await executeSql(
    scenario,
    "SELECT COUNT(*) AS count FROM user_account_states WHERE user_id = 'legacy-user';",
  );
  assert.equal(legacy[0].results[0].count, 0);

  await executeSql(
    scenario,
    "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('new-user', 'New', 'new@example.test', 0, 20, 20);",
  );
  const initialized = await executeSql(
    scenario,
    "SELECT user_id, status, version, created_at_ms, updated_at_ms FROM user_account_states WHERE user_id = 'new-user';",
  );
  assert.deepEqual(initialized[0].results, [
    {
      user_id: "new-user",
      status: "active",
      version: 1,
      created_at_ms: 20,
      updated_at_ms: 20,
    },
  ]);

  await assertRejected(
    scenario,
    "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('invalid-user', 'Invalid', 'invalid@example.test', 0, -1, -1);",
    /CHECK constraint failed/u,
  );
  const rolledBack = await executeSql(
    scenario,
    "SELECT COUNT(*) AS count FROM user WHERE id = 'invalid-user';",
  );
  assert.equal(rolledBack[0].results[0].count, 0);
});

test("membership lifecycle rows must match immutable Better Auth member identity", async (t) => {
  const scenario = await createMigratedScenario(t);
  await executeSql(
    scenario,
    "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('member-user', 'Member', 'member-state@example.test', 1, 1, 1); INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('other-user', 'Other', 'other-state@example.test', 1, 1, 1); INSERT INTO organization (id, name, slug, created_at) VALUES ('state-org', 'State Org', 'state-org', 1); INSERT INTO organization (id, name, slug, created_at) VALUES ('other-org', 'Other Org', 'other-org', 1); INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES ('state-org', 'active', 1, 1, 1); INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('state-member', 'state-org', 'member-user', 'member', 1);",
  );

  const missingIsNotSynthesized = await executeSql(
    scenario,
    "SELECT COUNT(*) AS count FROM membership_states WHERE member_id = 'state-member';",
  );
  assert.equal(missingIsNotSynthesized[0].results[0].count, 0);

  for (const statement of [
    "UPDATE member SET id = 'changed-member' WHERE id = 'state-member';",
    "UPDATE member SET organization_id = 'other-org' WHERE id = 'state-member';",
    "UPDATE member SET user_id = 'other-user' WHERE id = 'state-member';",
  ]) {
    await assertRejected(scenario, statement, /MEMBER_IDENTITY_IMMUTABLE/u);
  }

  await executeSql(
    scenario,
    "UPDATE member SET id = id, organization_id = organization_id, user_id = user_id WHERE id = 'state-member'; UPDATE member SET role = 'admin' WHERE id = 'state-member';",
  );
  const roleChanged = await executeSql(
    scenario,
    "SELECT id, organization_id, user_id, role FROM member WHERE id = 'state-member';",
  );
  assert.deepEqual(roleChanged[0].results, [
    {
      id: "state-member",
      organization_id: "state-org",
      user_id: "member-user",
      role: "admin",
    },
  ]);

  await assertRejected(
    scenario,
    "INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES ('state-member', 'state-org', 'other-user', 'active', 1, 1, 1);",
    /MEMBERSHIP_STATE_MEMBER_MISMATCH/u,
  );

  await executeSql(
    scenario,
    "INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES ('state-member', 'state-org', 'member-user', 'active', 1, 1, 1);",
  );
  await assertRejected(scenario, "UPDATE member SET user_id = 'other-user' WHERE id = 'state-member';", /MEMBER_IDENTITY_IMMUTABLE/u);

  await assertRejected(
    scenario,
    "UPDATE membership_states SET status = 'left', version = 2, updated_at_ms = 2 WHERE member_id = 'state-member';",
    /CHECK constraint failed/u,
  );
});

test("membership history keeps a unique operation and survives current membership deletion", async (t) => {
  const scenario = await createMigratedScenario(t);
  await executeSql(
    scenario,
    "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('history-user', 'History', 'history@example.test', 1, 1, 1); INSERT INTO organization (id, name, slug, created_at) VALUES ('history-org', 'History Org', 'history-org', 1); INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('history-member', 'history-org', 'history-user', 'member', 1); INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES ('history-member', 'history-org', 'history-user', 'active', 1, 1, 1); INSERT INTO membership_events (id, operation_id, payload_hash, organization_id, subject_user_id, actor_user_id, member_id_snapshot, event_type, previous_status, next_status, previous_role, next_role, occurred_at_ms, recorded_at_ms) VALUES ('event-1', 'operation-1', 'hash-1', 'history-org', 'history-user', NULL, 'history-member', 'joined', NULL, 'active', NULL, 'member', 1, 1);",
  );

  await assertRejected(
    scenario,
    "INSERT INTO membership_events (id, operation_id, payload_hash, organization_id, subject_user_id, actor_user_id, member_id_snapshot, event_type, previous_status, next_status, previous_role, next_role, occurred_at_ms, recorded_at_ms) VALUES ('event-2', 'operation-1', 'different-hash', 'history-org', 'history-user', NULL, 'history-member', 'role_changed', 'active', 'active', 'member', 'admin', 2, 2);",
    /UNIQUE constraint failed/u,
  );

  await executeSql(
    scenario,
    "DELETE FROM member WHERE id = 'history-member'; DELETE FROM user WHERE id = 'history-user'; DELETE FROM organization WHERE id = 'history-org';",
  );
  const retained = await executeSql(
    scenario,
    "SELECT operation_id, payload_hash, organization_id, subject_user_id, member_id_snapshot FROM membership_events; SELECT COUNT(*) AS count FROM membership_states; SELECT COUNT(*) AS count FROM member; SELECT COUNT(*) AS count FROM user WHERE id = 'history-user'; SELECT COUNT(*) AS count FROM organization WHERE id = 'history-org';",
  );
  assert.deepEqual(retained[0].results, [
    {
      operation_id: "operation-1",
      payload_hash: "hash-1",
      organization_id: "history-org",
      subject_user_id: "history-user",
      member_id_snapshot: "history-member",
    },
  ]);
  assert.equal(retained[1].results[0].count, 0);
  assert.equal(retained[2].results[0].count, 0);
  assert.equal(retained[3].results[0].count, 0);
  assert.equal(retained[4].results[0].count, 0);
});

test("migration refuses pre-existing duplicate organization memberships", async (t) => {
  const scenario = await createMigratedScenario(t, 5);
  await executeSql(
    scenario,
    "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('duplicate-user', 'Duplicate', 'duplicate@example.test', 1, 1, 1); INSERT INTO organization (id, name, slug, created_at) VALUES ('duplicate-org', 'Duplicate Org', 'duplicate-org', 1); INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('duplicate-member-1', 'duplicate-org', 'duplicate-user', 'member', 1); INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('duplicate-member-2', 'duplicate-org', 'duplicate-user', 'admin', 2);",
  );
  copyFileSync(
    path.join(trackedMigrations, migrationNames[5]),
    path.join(scenario.migrations, migrationNames[5]),
  );

  const rejected = await applyMigrations(scenario, { allowFailure: true });
  assert.notEqual(rejected.status, 0);
  assert.match(`${rejected.stdout}\n${rejected.stderr}`, /CHECK constraint failed/u);
  const after = await executeSql(
    scenario,
    "SELECT COUNT(*) AS migration_count FROM d1_migrations; SELECT COUNT(*) AS state_table_count FROM sqlite_schema WHERE type = 'table' AND name = 'membership_states';",
  );
  assert.equal(after[0].results[0].migration_count, 5);
  assert.equal(after[1].results[0].state_table_count, 0);
});

test("a failed migration rolls back and can be corrected before retry", async (t) => {
  const scenario = await createMigratedScenario(t, 1);

  const failureName = "0001_failure-probe.sql";
  const failurePath = path.join(scenario.migrations, failureName);
  writeFileSync(
    failurePath,
    "CREATE TABLE recovery_probe (value integer NOT NULL CHECK (value > 0));\nINSERT INTO recovery_probe (value) VALUES (-1);\n",
  );
  const failed = await applyMigrations(scenario, { allowFailure: true });
  assert.notEqual(failed.status, 0);
  assert.match(`${failed.stdout}\n${failed.stderr}`, /CHECK constraint failed/u);

  const afterFailure = await executeSql(
    scenario,
    "SELECT COUNT(*) AS history_count FROM d1_migrations; SELECT COUNT(*) AS table_count FROM sqlite_master WHERE type = 'table' AND name = 'recovery_probe';",
  );
  assert.equal(afterFailure[0].results[0].history_count, 1);
  assert.equal(afterFailure[1].results[0].table_count, 0);

  writeFileSync(
    failurePath,
    "CREATE TABLE recovery_probe (value integer NOT NULL CHECK (value > 0));\nINSERT INTO recovery_probe (value) VALUES (1);\n",
  );
  await applyMigrations(scenario);
  const recovered = await executeSql(
    scenario,
    "SELECT value FROM recovery_probe; SELECT name FROM d1_migrations ORDER BY id;",
  );
  assert.deepEqual(recovered[0].results, [{ value: 1 }]);
  assert.equal(recovered[1].results.at(-1).name, failureName);
});

test("SQLite rejects invalid audit log values including one-sided targets", async (t) => {
  const scenario = await createMigratedScenario(t);
  await executeSql(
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
    await assertRejected(scenario, statement, /constraint failed/u);
  }

  const rows = await executeSql(scenario, "SELECT COUNT(*) AS count FROM audit_logs;");
  assert.equal(rows[0].results[0].count, 2);
});

test("operator audit rows survive the feature suspension migration and both tables reject malformed suspensions", async (t) => {
  const beforeSuspensions = migrationNames.indexOf("0030_organization-feature-suspensions.sql");
  const scenario = await createMigratedScenario(t, beforeSuspensions);
  await executeSql(
    scenario,
    "INSERT INTO operator_audit_logs (id, operator_user_id, action, created_at_ms) VALUES ('view', 'operator-1', 'ops.overview.view', 1), ('list', 'operator-1', 'ops.organization_application.list', 2); INSERT INTO operator_audit_logs (id, operator_user_id, action, target_type, target_id, created_at_ms) VALUES ('approve', 'operator-1', 'ops.organization_application.approve', 'organization_application', 'application-1', 3);",
  );
  copyFileSync(
    path.join(trackedMigrations, migrationNames[beforeSuspensions]),
    path.join(scenario.migrations, migrationNames[beforeSuspensions]),
  );
  await applyMigrations(scenario);

  const upgraded = await executeSql(scenario, "SELECT id, action, target_type, target_id, feature_id, reason FROM operator_audit_logs ORDER BY created_at_ms;");
  assert.deepEqual(upgraded[0].results, [
    { id: "view", action: "ops.overview.view", target_type: null, target_id: null, feature_id: null, reason: null },
    { id: "list", action: "ops.organization_application.list", target_type: null, target_id: null, feature_id: null, reason: null },
    { id: "approve", action: "ops.organization_application.approve", target_type: "organization_application", target_id: "application-1", feature_id: null, reason: null },
  ]);

  await executeSql(
    scenario,
    "INSERT INTO organization (id, name, slug, created_at) VALUES ('org-1', 'One', 'one', 1); INSERT INTO organization_feature_suspensions (organization_id, feature_id, reason, suspended_by_user_id, suspended_at_ms) VALUES ('org-1', 'mail', '点検', 'operator-1', 4); INSERT INTO operator_audit_logs (id, operator_user_id, action, target_type, target_id, feature_id, reason, created_at_ms) VALUES ('suspend', 'operator-1', 'ops.organization_feature.suspend', 'organization_feature', 'org-1', 'mail', '点検', 4);",
  );
  const invalidStatements = [
    "INSERT INTO organization_feature_suspensions (organization_id, feature_id, reason, suspended_by_user_id, suspended_at_ms) VALUES ('org-1', 'chat', '点検', 'operator-1', 5);",
    "INSERT INTO organization_feature_suspensions (organization_id, feature_id, reason, suspended_by_user_id, suspended_at_ms) VALUES ('org-1', 'nurie', ' 点検', 'operator-1', 5);",
    `INSERT INTO organization_feature_suspensions (organization_id, feature_id, reason, suspended_by_user_id, suspended_at_ms) VALUES ('org-1', 'nurie', '${"あ".repeat(501)}', 'operator-1', 5);`,
    "INSERT INTO organization_feature_suspensions (organization_id, feature_id, reason, suspended_by_user_id, suspended_at_ms) VALUES ('org-1', 'nurie', '点検', ' ', 5);",
    "INSERT INTO operator_audit_logs (id, operator_user_id, action, target_type, target_id, feature_id, reason, created_at_ms) VALUES ('old-target', 'operator-1', 'ops.organization_feature.suspend', 'organization', 'org-1', 'mail', '点検', 5);",
    "INSERT INTO operator_audit_logs (id, operator_user_id, action, target_type, target_id, feature_id, reason, created_at_ms) VALUES ('unknown-app', 'operator-1', 'ops.organization_feature.resume', 'organization_feature', 'org-1', 'chat', '点検', 5);",
    "INSERT INTO operator_audit_logs (id, operator_user_id, action, target_type, target_id, feature_id, created_at_ms) VALUES ('no-reason', 'operator-1', 'ops.organization_feature.resume', 'organization_feature', 'org-1', 'mail', 5);",
    "INSERT INTO operator_audit_logs (id, operator_user_id, action, feature_id, created_at_ms) VALUES ('view-feature', 'operator-1', 'ops.overview.view', 'mail', 5);",
  ];
  for (const statement of invalidStatements) {
    await assertRejected(scenario, statement, /constraint failed/u);
  }
  const counts = await executeSql(scenario, "SELECT COUNT(*) AS count FROM organization_feature_suspensions; SELECT COUNT(*) AS count FROM operator_audit_logs;");
  assert.equal(counts[0].results[0].count, 1);
  assert.equal(counts[1].results[0].count, 4);
});

test("drafts, saved versions and shares survive the geki migration and geki becomes a draft feature", async (t) => {
  const beforeGeki = migrationNames.indexOf("0031_geki-drafts.sql");
  const scenario = await createMigratedScenario(t, beforeGeki);
  const created = "2026-12-16T00:00:00.000Z";
  const expires = "2027-12-16T00:00:00.000Z";
  const draft = (id, runId, featureId) => `INSERT INTO drafts (id, run_id, organization_id, user_id, artifact_id, feature_id, revision, last_version, text, retention_expires_at, created_at, updated_at) VALUES ('${id}', '${runId}', 'org-1', 'user-1', 'result-${runId}', '${featureId}', 2, 1, '{}', '${expires}', '${created}', '${created}');`;
  const share = (id, featureId) => `INSERT INTO shared_artifacts (id, organization_id, author_user_id, author_member_id, feature_id, visibility, status, text, created_at, retention_expires_at) VALUES ('${id}', 'org-1', NULL, 'member-1', '${featureId}', 'organization', 'active', '{}', '${created}', '${expires}');`;
  await executeSql(scenario, [
    insertRunSql("run-mail", "mail", created),
    draft("draft-mail", "run-mail", "mail"),
    "INSERT INTO artifact_versions (draft_id, version, text, saved_by, saved_at) VALUES ('draft-mail', 1, '{}', 'user-1', '2026-12-16T00:00:00.000Z');",
    share("share-mail", "mail"),
  ].join(" "));
  await assertRejected(scenario, `${insertRunSql("run-geki-old", "geki", created)} ${draft("draft-geki-old", "run-geki-old", "geki")}`, /constraint failed/u);

  copyFileSync(path.join(trackedMigrations, migrationNames[beforeGeki]), path.join(scenario.migrations, migrationNames[beforeGeki]));
  await applyMigrations(scenario);

  const kept = await executeSql(scenario, "SELECT id, feature_id, revision, last_version FROM drafts; SELECT draft_id, version FROM artifact_versions; SELECT id, feature_id, status FROM shared_artifacts;");
  assert.deepEqual(kept[0].results, [{ id: "draft-mail", feature_id: "mail", revision: 2, last_version: 1 }]);
  assert.deepEqual(kept[1].results, [{ draft_id: "draft-mail", version: 1 }]);
  assert.deepEqual(kept[2].results, [{ id: "share-mail", feature_id: "mail", status: "active" }]);

  await executeSql(scenario, `${insertRunSql("run-geki", "geki", created)} ${draft("draft-geki", "run-geki", "geki")} ${share("share-geki", "geki")}`);
  for (const statement of [
    `${insertRunSql("run-nurie", "nurie", created)} ${draft("draft-nurie", "run-nurie", "nurie")}`,
    share("share-nurie", "nurie"),
  ]) {
    await assertRejected(scenario, statement, /constraint failed/u);
  }
  await executeSql(scenario, "DELETE FROM drafts WHERE id = 'draft-mail';");
  const cascaded = await executeSql(scenario, "SELECT COUNT(*) AS count FROM artifact_versions; SELECT COUNT(*) AS count FROM drafts; SELECT COUNT(*) AS count FROM shared_artifacts;");
  assert.equal(cascaded[0].results[0].count, 0);
  assert.equal(cascaded[1].results[0].count, 1);
  assert.equal(cascaded[2].results[0].count, 2);
});

test("feedback submissions keep the rating apart from the provided snapshot and drop with the user", async (t) => {
  const scenario = await createMigratedScenario(t);
  const insert = (id, runId, rating, consentId, snapshot, expiresAtMs = snapshot === null ? null : 10) =>
    `INSERT INTO feedback_submissions (id, user_id, organization_id, run_id, rating, consent_id, snapshot_content, snapshot_expires_at_ms, created_at_ms, updated_at_ms) VALUES ('${id}', 'user-1', 'org-1', '${runId}', ${rating}, ${consentId === null ? "NULL" : `'${consentId}'`}, ${snapshot === null ? "NULL" : `'${snapshot}'`}, ${expiresAtMs ?? "NULL"}, 1, 2);`;
  await executeSql(scenario, [
    "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('user-1', 'One', 'one@example.test', 1, 1, 1);",
    "INSERT INTO consent_records (id, user_id, purpose, resource_scope, consent_version, recorded_at_ms, withdrawn_at_ms) VALUES ('consent-1', 'user-1', 'quality_improvement', 'run-low', '2026-12-16', 1, NULL);",
    insert("rating-only", "run-high", 1, null, null),
    insert("provided", "run-low", -1, "consent-1", "{}"),
    insert("withdrawn", "run-low-2", -1, "consent-1", null),
  ].join(" "));
  for (const statement of [
    insert("zero", "run-a", 0, null, null),
    insert("five", "run-b", 5, null, null),
    insert("high-with-consent", "run-c", 1, "consent-1", null),
    insert("snapshot-without-consent", "run-d", -1, null, "{}"),
    insert("empty-snapshot", "run-e", -1, "consent-1", ""),
    insert("duplicate-run", "run-high", -1, null, null),
    insert("blank-run", "", 1, null, null),
    insert("unknown-consent", "run-f", -1, "consent-missing", "{}"),
    insert("snapshot-without-expiry", "run-i", -1, "consent-1", "{}", null),
    insert("expiry-without-snapshot", "run-j", -1, "consent-1", null, 10),
    insert("expiry-before-update", "run-k", -1, "consent-1", "{}", 2),
    "INSERT INTO feedback_submissions (id, user_id, organization_id, run_id, rating, created_at_ms, updated_at_ms) VALUES ('backwards', 'user-1', 'org-1', 'run-h', 1, 2, 1);",
  ]) {
    await assertRejected(scenario, statement, /constraint failed/u);
  }
  assert.equal((await executeSql(scenario, "SELECT COUNT(*) AS count FROM feedback_submissions;"))[0].results[0].count, 3);
  await executeSql(scenario, "DELETE FROM user WHERE id = 'user-1';");
  assert.equal((await executeSql(scenario, "SELECT COUNT(*) AS count FROM feedback_submissions;"))[0].results[0].count, 0);
});

test("consent records and provided feedback survive the external AI consent migration, which stays append-only", async (t) => {
  const beforeExternalAi = migrationNames.indexOf("0034_external-ai-consent.sql");
  const scenario = await createMigratedScenario(t, beforeExternalAi);
  const consent = (id, purpose, scope) =>
    `INSERT INTO consent_records (id, user_id, purpose, resource_scope, consent_version, recorded_at_ms, withdrawn_at_ms) VALUES ('${id}', 'user-1', '${purpose}', '${scope}', 'v1', 1, NULL);`;
  await executeSql(scenario, [
    "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('user-1', 'One', 'one@example.test', 1, 1, 1);",
    consent("terms-1", "terms_privacy", "terms"),
    consent("quality-1", "quality_improvement", "run-low"),
    "INSERT INTO feedback_submissions (id, user_id, organization_id, run_id, rating, consent_id, snapshot_content, snapshot_expires_at_ms, created_at_ms, updated_at_ms) VALUES ('provided', 'user-1', 'org-1', 'run-low', -1, 'quality-1', '{}', 10, 1, 2);",
  ].join(" "));
  await assertRejected(scenario, consent("external-old", "external_ai", "ai_providers"), /constraint failed/u);

  copyFileSync(path.join(trackedMigrations, migrationNames[beforeExternalAi]), path.join(scenario.migrations, migrationNames[beforeExternalAi]));
  await applyMigrations(scenario);

  const kept = await executeSql(scenario, "SELECT id, purpose FROM consent_records ORDER BY id; SELECT id, consent_id, snapshot_content FROM feedback_submissions;");
  assert.deepEqual(kept[0].results, [{ id: "quality-1", purpose: "quality_improvement" }, { id: "terms-1", purpose: "terms_privacy" }]);
  assert.deepEqual(kept[1].results, [{ id: "provided", consent_id: "quality-1", snapshot_content: "{}" }]);

  await executeSql(scenario, consent("external-1", "external_ai", "ai_providers"));
  for (const statement of [
    consent("unknown-purpose", "marketing", "ai_providers"),
    "UPDATE consent_records SET purpose = 'terms_privacy' WHERE id = 'external-1';",
    "DELETE FROM consent_records WHERE id = 'external-1';",
  ]) {
    await assertRejected(scenario, statement, /constraint failed|CONSENT_RECORD_APPEND_ONLY/u);
  }
  await executeSql(scenario, "UPDATE consent_records SET withdrawn_at_ms = 5 WHERE id = 'external-1';");
  assert.deepEqual((await executeSql(scenario, "SELECT withdrawn_at_ms FROM consent_records WHERE id = 'external-1';"))[0].results, [{ withdrawn_at_ms: 5 }]);
  await executeSql(scenario, "DELETE FROM user WHERE id = 'user-1';");
  const dropped = await executeSql(scenario, "SELECT COUNT(*) AS count FROM consent_records; SELECT COUNT(*) AS count FROM feedback_submissions;");
  assert.equal(dropped[0].results[0].count, 0);
  assert.equal(dropped[1].results[0].count, 0);
});

test("deletion jobs allow one pending account deletion per user and outlive the purged user with a tombstone", async (t) => {
  const scenario = await createMigratedScenario(t);
  const tombstone = ({ id = "account:user-2:user_request", organization = "NULL", user = "user-2", type = "account", resource = "user-2", cause = "user_request", deadline = "'2026-12-16T00:00:00.000Z'", job = "'purged-1'" } = {}) =>
    `INSERT INTO deletion_tombstones (id, organization_id, user_id, resource_type, resource_id, cause, requested_at, cancellation_deadline, purge_due_at, d1_completed_at, job_id) VALUES ('${id}', ${organization}, '${user}', '${type}', '${resource}', '${cause}', '2026-11-16T00:00:00.000Z', ${deadline}, '2026-12-16T00:00:00.000Z', '2026-12-16T01:00:00.000Z', ${job});`;
  const job = (id, userId, key, status, cancelled = "NULL", purged = "NULL", scope = "account") =>
    `INSERT INTO deletion_jobs (id, scope, user_id, idempotency_key, status, requested_at_ms, purge_at_ms, cancelled_at_ms, purged_at_ms) VALUES ('${id}', '${scope}', '${userId}', '${key}', '${status}', 100, 200, ${cancelled}, ${purged});`;
  await executeSql(scenario, [
    "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('user-1', 'One', 'one@example.test', 1, 1, 1);",
    job("pending-1", "user-1", "deletion-key-000001", "pending"),
    job("cancelled-1", "user-1", "deletion-key-000002", "cancelled", 150),
    job("purged-1", "user-2", "deletion-key-000003", "purged", "NULL", 200),
    tombstone(),
    tombstone({ id: "ai-run-input:run-1:retention_expired", organization: "'garden-1'", user: "user-1", type: "ai_run_input", resource: "run-1", cause: "retention_expired", deadline: "NULL", job: "NULL" }),
  ].join(" "));
  for (const statement of [
    job("pending-2", "user-1", "deletion-key-000004", "pending"),
    job("same-key", "user-1", "deletion-key-000001", "cancelled", 150),
    job("short-key", "user-3", "short", "pending"),
    job("conversation", "user-3", "deletion-key-000005", "pending", "NULL", "NULL", "conversation"),
    job("unknown-status", "user-3", "deletion-key-000006", "waiting"),
    job("cancel-after-deadline", "user-3", "deletion-key-000007", "cancelled", 200),
    job("purged-early", "user-3", "deletion-key-000008", "purged", "NULL", 199),
    job("pending-with-cancel", "user-3", "deletion-key-000009", "pending", 150),
    "INSERT INTO deletion_jobs (id, scope, user_id, idempotency_key, status, requested_at_ms, purge_at_ms) VALUES ('backwards', 'account', 'user-3', 'deletion-key-000010', 'pending', 200, 100);",
    "UPDATE deletion_jobs SET last_purge_attempt_at_ms = 150 WHERE id = 'pending-1';",
    tombstone({ id: "account:user-2:again" }),
    tombstone({ id: "conversation-1", type: "conversation", resource: "c-1" }),
    tombstone({ id: "account-retention", user: "user-4", resource: "user-4", cause: "retention_expired" }),
    tombstone({ id: "account-missing-job", user: "user-4", resource: "user-4", job: "'missing-job'" }),
    tombstone({ id: "account-without-job", user: "user-4", resource: "user-4", job: "NULL" }),
    tombstone({ id: "account-other-user", user: "user-4", resource: "user-5" }),
    tombstone({ id: "account-in-garden", user: "user-4", resource: "user-4", organization: "'garden-1'" }),
    tombstone({ id: "account-without-deadline", user: "user-4", resource: "user-4", deadline: "NULL" }),
    tombstone({ id: "input-without-garden", user: "user-1", type: "ai_run_input", resource: "run-2", cause: "retention_expired", deadline: "NULL", job: "NULL" }),
    tombstone({ id: "input-with-job", organization: "'garden-1'", user: "user-1", type: "ai_run_input", resource: "run-3", cause: "retention_expired", deadline: "NULL" }),
    tombstone({ id: "input-with-deadline", organization: "'garden-1'", user: "user-1", type: "ai_run_input", resource: "run-4", cause: "retention_expired", job: "NULL" }),
  ]) {
    await assertRejected(scenario, statement, /constraint failed/u);
  }
  await executeSql(scenario, "DELETE FROM user WHERE id = 'user-1';");
  assert.equal((await executeSql(scenario, "SELECT COUNT(*) AS count FROM deletion_jobs;"))[0].results[0].count, 3);
  await assertRejected(scenario, "DELETE FROM deletion_jobs WHERE id = 'purged-1';", /FOREIGN KEY constraint failed/u);
});

test("organization states survive the test-garden flag migration and usage events keep one row per artifact and kind", async (t) => {
  const beforeFlag = migrationNames.indexOf("0035_artifact-usage-events.sql");
  const scenario = await createMigratedScenario(t, beforeFlag);
  await executeSql(scenario, [
    "INSERT INTO organization (id, name, slug, created_at) VALUES ('org-1', 'One', 'one', 1), ('org-2', 'Two', 'two', 1);",
    "INSERT INTO organization_states (organization_id, status, version, created_at_ms, updated_at_ms) VALUES ('org-1', 'active', 3, 1, 2), ('org-2', 'suspended', 1, 1, 1);",
    "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('user-1', 'One', 'one@example.test', 1, 1, 1);",
    "INSERT INTO member (id, organization_id, user_id, role, created_at) VALUES ('member-1', 'org-1', 'user-1', 'owner', 1);",
    "INSERT INTO membership_states (member_id, organization_id, user_id, status, version, created_at_ms, updated_at_ms) VALUES ('member-1', 'org-1', 'user-1', 'active', 1, 1, 1);",
  ].join(" "));

  copyFileSync(path.join(trackedMigrations, migrationNames[beforeFlag]), path.join(scenario.migrations, migrationNames[beforeFlag]));
  await applyMigrations(scenario);

  const kept = await executeSql(scenario, "SELECT organization_id, status, is_test, version FROM organization_states ORDER BY organization_id; SELECT COUNT(*) AS count FROM membership_states;");
  assert.deepEqual(kept[0].results, [
    { organization_id: "org-1", status: "active", is_test: 0, version: 3 },
    { organization_id: "org-2", status: "suspended", is_test: 0, version: 1 },
  ]);
  assert.equal(kept[1].results[0].count, 1);

  const event = (artifactId, kind, occurredAtMs = 10) => `INSERT INTO artifact_usage_events (organization_id, artifact_id, event, feature_id, occurred_at_ms) VALUES ('org-1', '${artifactId}', '${kind}', 'mail', ${occurredAtMs});`;
  await executeSql(scenario, [
    "UPDATE organization_states SET is_test = 1 WHERE organization_id = 'org-2';",
    event("result-1", "generated"),
    event("result-1", "copy"),
    event("result-1", "save"),
    event("result-1", "share"),
    "INSERT INTO artifact_usage_events (organization_id, artifact_id, event, feature_id, occurred_at_ms) VALUES ('org-1', 'result-1', 'copy', 'mail', 20) ON CONFLICT DO NOTHING;",
  ].join(" "));
  for (const statement of [
    "UPDATE organization_states SET is_test = 2 WHERE organization_id = 'org-1';",
    event("result-1", "copy", 30),
    event("result-2", "download"),
    event("", "generated"),
    event("result-3", "generated", -1),
    "INSERT INTO artifact_usage_events (organization_id, artifact_id, event, feature_id, occurred_at_ms) VALUES ('org-1', 'result-4', 'generated', ' ', 10);",
  ]) {
    await assertRejected(scenario, statement, /constraint failed/u);
  }
  const events = await executeSql(scenario, "SELECT event, occurred_at_ms FROM artifact_usage_events ORDER BY event; SELECT organization_id, is_test FROM organization_states ORDER BY organization_id;");
  assert.deepEqual(events[0].results, [
    { event: "copy", occurred_at_ms: 10 },
    { event: "generated", occurred_at_ms: 10 },
    { event: "save", occurred_at_ms: 10 },
    { event: "share", occurred_at_ms: 10 },
  ]);
  assert.deepEqual(events[1].results, [{ organization_id: "org-1", is_test: 0 }, { organization_id: "org-2", is_test: 1 }]);
});

test("operator audit rows survive the quota grant migration and grants reject malformed amounts, periods and revocations", async (t) => {
  const beforeGrants = migrationNames.indexOf("0036_organization-quota-grants.sql");
  const scenario = await createMigratedScenario(t, beforeGrants);
  await executeSql(
    scenario,
    "INSERT INTO organization (id, name, slug, created_at) VALUES ('org-1', 'One', 'one', 1); INSERT INTO operator_audit_logs (id, operator_user_id, action, created_at_ms) VALUES ('view', 'operator-1', 'ops.overview.view', 1); INSERT INTO operator_audit_logs (id, operator_user_id, action, target_type, target_id, feature_id, reason, created_at_ms) VALUES ('suspend', 'operator-1', 'ops.organization_feature.suspend', 'organization_feature', 'org-1', 'mail', '点検', 2);",
  );
  await assertRejected(
    scenario,
    "INSERT INTO operator_audit_logs (id, operator_user_id, action, target_type, target_id, feature_id, reason, created_at_ms) VALUES ('grant-early', 'operator-1', 'ops.organization_quota_grant.create', 'organization_feature', 'org-1', 'mail', '行事', 3);",
    /constraint failed/u,
  );
  copyFileSync(path.join(trackedMigrations, migrationNames[beforeGrants]), path.join(scenario.migrations, migrationNames[beforeGrants]));
  await applyMigrations(scenario);

  const upgraded = await executeSql(scenario, "SELECT id, action, feature_id, reason FROM operator_audit_logs ORDER BY created_at_ms;");
  assert.deepEqual(upgraded[0].results, [
    { id: "view", action: "ops.overview.view", feature_id: null, reason: null },
    { id: "suspend", action: "ops.organization_feature.suspend", feature_id: "mail", reason: "点検" },
  ]);

  const audit = "INSERT INTO operator_audit_logs (id, operator_user_id, action, target_type, target_id, feature_id, reason, quota_grant_id, quota_user_credits, quota_expires_at_ms, created_at_ms)";
  const grant = (id, columns, values) => `INSERT INTO organization_quota_grants (id, organization_id, feature_id, user_credits, reason, granted_by_user_id, granted_at_ms, expires_at_ms${columns}) VALUES ('${id}', 'org-1', ${values});`;
  await executeSql(scenario, [
    grant("grant-1", "", "'mail', 10, '行事', 'operator-1', 10, 20"),
    grant("grant-2", ", revoked_by_user_id, revoked_at_ms, revocation_reason", "'nurie', 1000, '行事', 'operator-1', 10, 20, 'operator-1', 15, '取りやめ'"),
    `${audit} VALUES ('grant', 'operator-1', 'ops.organization_quota_grant.create', 'organization_feature', 'org-1', 'mail', '行事', 'grant-1', 10, 20, 3), ('revoke', 'operator-1', 'ops.organization_quota_grant.revoke', 'organization_feature', 'org-1', 'nurie', '取りやめ', 'grant-2', 1000, 20, 4);`,
  ].join(" "));
  const invalidStatements = [
    grant("bad-feature", "", "'chat', 1, '行事', 'operator-1', 10, 20"),
    grant("bad-zero", "", "'mail', 0, '行事', 'operator-1', 10, 20"),
    grant("bad-large", "", "'mail', 1001, '行事', 'operator-1', 10, 20"),
    grant("bad-real", "", "'mail', 1.5, '行事', 'operator-1', 10, 20"),
    grant("bad-reason", "", "'mail', 1, ' 行事', 'operator-1', 10, 20"),
    grant("bad-long", "", `'mail', 1, '${"あ".repeat(501)}', 'operator-1', 10, 20`),
    grant("bad-period", "", "'mail', 1, '行事', 'operator-1', 20, 20"),
    grant("bad-granter", "", "'mail', 1, '行事', ' ', 10, 20"),
    grant("bad-partial", ", revoked_at_ms", "'mail', 1, '行事', 'operator-1', 10, 20, 15"),
    grant("bad-after", ", revoked_by_user_id, revoked_at_ms, revocation_reason", "'mail', 1, '行事', 'operator-1', 10, 20, 'operator-1', 20, '取りやめ'"),
    grant("bad-before", ", revoked_by_user_id, revoked_at_ms, revocation_reason", "'mail', 1, '行事', 'operator-1', 10, 20, 'operator-1', 9, '取りやめ'"),
    grant("bad-revocation-reason", ", revoked_by_user_id, revoked_at_ms, revocation_reason", "'mail', 1, '行事', 'operator-1', 10, 20, 'operator-1', 15, ' '"),
    "INSERT INTO operator_audit_logs (id, operator_user_id, action, target_type, target_id, feature_id, created_at_ms) VALUES ('no-reason', 'operator-1', 'ops.organization_quota_grant.create', 'organization_feature', 'org-1', 'mail', 5);",
    `${audit} VALUES ('no-grant', 'operator-1', 'ops.organization_quota_grant.create', 'organization_feature', 'org-1', 'mail', '行事', NULL, 10, 20, 5);`,
    `${audit} VALUES ('bad-credits', 'operator-1', 'ops.organization_quota_grant.revoke', 'organization_feature', 'org-1', 'mail', '行事', 'grant-1', 0, 20, 5);`,
    `${audit} VALUES ('no-expiry', 'operator-1', 'ops.organization_quota_grant.create', 'organization_feature', 'org-1', 'mail', '行事', 'grant-1', 10, NULL, 5);`,
    `${audit} VALUES ('suspend-grant', 'operator-1', 'ops.organization_feature.suspend', 'organization_feature', 'org-1', 'mail', '点検', 'grant-1', 10, 20, 5);`,
    `${audit} VALUES ('view-grant', 'operator-1', 'ops.overview.view', NULL, NULL, NULL, NULL, 'grant-1', NULL, NULL, 5);`,
    `${audit} VALUES ('padded-reason', 'operator-1', 'ops.organization_feature.suspend', 'organization_feature', 'org-1', 'mail', ' 点検', NULL, NULL, NULL, 5);`,
    `${audit} VALUES ('long-reason', 'operator-1', 'ops.organization_feature.suspend', 'organization_feature', 'org-1', 'mail', '${"あ".repeat(501)}', NULL, NULL, NULL, 5);`,
  ];
  for (const statement of invalidStatements) {
    await assertRejected(scenario, statement, /constraint failed/u);
  }
  const counts = await executeSql(scenario, "SELECT COUNT(*) AS count FROM organization_quota_grants; SELECT COUNT(*) AS count FROM operator_audit_logs;");
  assert.equal(counts[0].results[0].count, 2);
  assert.equal(counts[1].results[0].count, 4);
  await executeSql(scenario, "DELETE FROM organization WHERE id = 'org-1';");
  assert.equal((await executeSql(scenario, "SELECT COUNT(*) AS count FROM organization_quota_grants;"))[0].results[0].count, 0, "園を消すと枠も消える");
});

test("every stored row survives the seven-app migration, and the seven apps become drafts, shares, suspensions, grants and operator audits", async (t) => {
  const beforeSevenApps = migrationNames.indexOf("0042_seven-app-features.sql");
  const scenario = await createMigratedScenario(t, beforeSevenApps);
  const created = "2026-12-29T00:00:00.000Z";
  const revoked = "2026-12-30T00:00:00.000Z";
  const expires = "2027-12-29T00:00:00.000Z";
  const sevenApps = ["otayori", "denwa", "hiyari", "asobi", "hattatsu", "ehon", "kotoba"];
  const textFeatures = ["mail", "seisaku", "youroku", "geki"];
  const features = [...textFeatures, "nurie", "illust", "unlimited"];
  const draft = (featureId) => `INSERT INTO drafts (id, run_id, organization_id, user_id, artifact_id, feature_id, revision, last_version, text, retention_expires_at, created_at, updated_at) VALUES ('draft-${featureId}', 'run-${featureId}', 'org-1', 'user-1', 'result-${featureId}', '${featureId}', 3, 2, '下書き ${featureId}', '${expires}', '${created}', '${created}');`;
  const versions = (featureId) => `INSERT INTO artifact_versions (draft_id, version, text, saved_by, saved_at) VALUES ('draft-${featureId}', 1, '版1 ${featureId}', 'user-1', '${created}'), ('draft-${featureId}', 2, '版2 ${featureId}', 'user-1', '${revoked}');`;
  const share = (featureId, status = "active", revocation = "NULL, NULL") => `INSERT INTO shared_artifacts (id, organization_id, author_user_id, author_member_id, feature_id, visibility, status, text, created_at, retention_expires_at, revoked_at, delete_after) VALUES ('share-${status}-${featureId}', 'org-1', 'user-1', 'member-1', '${featureId}', 'administrators', '${status}', '共有 ${featureId}', '${created}', '${expires}', ${revocation});`;
  const suspension = (featureId) => `INSERT INTO organization_feature_suspensions (organization_id, feature_id, reason, suspended_by_user_id, suspended_at_ms) VALUES ('org-1', '${featureId}', '点検', 'operator-1', 4);`;
  const grant = (featureId, revocation = "NULL, NULL, NULL") => `INSERT INTO organization_quota_grants (id, organization_id, feature_id, user_credits, reason, granted_by_user_id, granted_at_ms, expires_at_ms, revoked_by_user_id, revoked_at_ms, revocation_reason) VALUES ('grant-${featureId}', 'org-1', '${featureId}', 10, '行事', 'operator-1', 10, 20, ${revocation});`;
  const audits = (featureId) => `INSERT INTO operator_audit_logs (id, operator_user_id, action, target_type, target_id, feature_id, reason, quota_grant_id, quota_user_credits, quota_expires_at_ms, created_at_ms) VALUES ('suspend-${featureId}', 'operator-1', 'ops.organization_feature.suspend', 'organization_feature', 'org-1', '${featureId}', '点検', NULL, NULL, NULL, 4), ('grant-${featureId}', 'operator-1', 'ops.organization_quota_grant.create', 'organization_feature', 'org-1', '${featureId}', '行事', 'grant-${featureId}', 10, 20, 5);`;
  const storedText = (featureId) => [draft(featureId), versions(featureId), share(featureId)];
  const storedOperations = (featureId) => [suspension(featureId), grant(featureId), audits(featureId)];
  const tables = ["ai_runs", "drafts", "artifact_versions", "shared_artifacts", "organization_feature_suspensions", "organization_quota_grants", "operator_audit_logs"];
  const everyRow = async () => {
    const results = await executeSql(scenario, tables.map((table) => `SELECT * FROM ${table} ORDER BY 1, 2;`).join(" "));
    return Object.fromEntries(tables.map((table, index) => [table, results[index].results]));
  };

  await executeSql(scenario, [
    "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('user-1', 'One', 'one@example.test', 1, 1, 1);",
    "INSERT INTO organization (id, name, slug, created_at) VALUES ('org-1', 'One', 'one', 1);",
    ...[...features, ...sevenApps].map((featureId) => insertRunSql(`run-${featureId}`, featureId, created)),
    ...textFeatures.flatMap(storedText),
    share("mail", "revoked", `'${revoked}', '${expires}'`),
    ...features.filter((featureId) => featureId !== "nurie").flatMap(storedOperations),
    suspension("nurie"),
    grant("nurie", "'operator-1', 15, '取りやめ'"),
    "INSERT INTO operator_audit_logs (id, operator_user_id, action, created_at_ms) VALUES ('view', 'operator-1', 'ops.overview.view', 1);",
    "INSERT INTO operator_audit_logs (id, operator_user_id, action, target_type, target_id, created_at_ms) VALUES ('approve', 'operator-1', 'ops.organization_application.approve', 'organization_application', 'application-1', 2);",
  ].join(" "));
  for (const statement of [draft("otayori"), share("otayori"), ...storedOperations("otayori")]) {
    await assertRejected(scenario, statement, /CHECK constraint failed/u);
  }
  const everyObject = async () => (await executeSql(scenario, "SELECT type, name, tbl_name FROM sqlite_master ORDER BY type, name;"))[0].results;
  const objectsBefore = await everyObject();
  const before = await everyRow();
  assert.deepEqual(Object.values(before).map((rows) => rows.length), [14, 4, 8, 5, 7, 7, 14]);

  copyFileSync(path.join(trackedMigrations, migrationNames[beforeSevenApps]), path.join(scenario.migrations, migrationNames[beforeSevenApps]));
  await applyMigrations(scenario);

  assert.deepEqual(await everyRow(), before);
  assert.deepEqual(await everyObject(), objectsBefore, "表・索引・トリガーは増えも減りもしない");
  assert.deepEqual((await executeSql(scenario, "PRAGMA foreign_key_check;"))[0].results, []);

  await executeSql(scenario, sevenApps.flatMap((featureId) => [...storedText(featureId), ...storedOperations(featureId)]).join(" "));
  await executeSql(scenario, insertRunSql("run-text", "text", created));
  for (const statement of [
    ...["nurie", "illust", "unlimited", "text"].flatMap((featureId) => [draft(featureId), share(featureId)]),
    suspension("text"),
    grant("text"),
    audits("text"),
  ]) {
    await assertRejected(scenario, statement, /CHECK constraint failed/u);
  }

  await executeSql(scenario, "DELETE FROM drafts WHERE id = 'draft-otayori'; DELETE FROM organization WHERE id = 'org-1';");
  const after = await everyRow();
  assert.equal(after.artifact_versions.some((row) => row.draft_id === "draft-otayori"), false, "下書きを消すと版も消える");
  assert.deepEqual([after.organization_feature_suspensions, after.organization_quota_grants], [[], []], "園を消すと停止と枠も消える");
});

async function grantedResources(scenario) {
  return (await executeSql(scenario, "SELECT grant_id, resource_id FROM support_access_grant_resources ORDER BY 1, 2;"))[0].results;
}

test("operator audits survive the support-grant migration, and grants and their audits accept only complete rows and leave with the people and the garden", async (t) => {
  const beforeGrants = migrationNames.indexOf("0043_support-access-grants.sql");
  const scenario = await createMigratedScenario(t, beforeGrants);
  const audits = async () => (await executeSql(scenario, "SELECT * FROM operator_audit_logs ORDER BY id;"))[0].results;
  const audit = (id, columns, values) => `INSERT INTO operator_audit_logs (id, operator_user_id, action, ${columns}, created_at_ms) VALUES ('${id}', 'operator-1', ${values}, 5);`;
  await executeSql(scenario, [
    "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('user-1', 'One', 'one@example.test', 1, 1, 1), ('user-2', 'Two', 'two@example.test', 1, 1, 1), ('operator-1', 'Op', 'op@example.test', 1, 1, 1);",
    "INSERT INTO organization (id, name, slug, created_at) VALUES ('org-1', 'One', 'one', 1), ('org-2', 'Two', 'two', 1);",
    "INSERT INTO operator_audit_logs (id, operator_user_id, action, created_at_ms) VALUES ('view', 'operator-1', 'ops.overview.view', 1);",
    audit("approve", "target_type, target_id", "'ops.organization_application.approve', 'organization_application', 'application-1'"),
    audit("suspend", "target_type, target_id, feature_id, reason", "'ops.organization_feature.suspend', 'organization_feature', 'org-1', 'mail', '点検'"),
    audit("quota", "target_type, target_id, feature_id, reason, quota_grant_id, quota_user_credits, quota_expires_at_ms", "'ops.organization_quota_grant.create', 'organization_feature', 'org-1', 'mail', '行事', 'grant-1', 10, 20"),
  ].join(" "));
  const before = await audits();
  assert.equal(before.length, 4);

  copyFileSync(path.join(trackedMigrations, migrationNames[beforeGrants]), path.join(scenario.migrations, migrationNames[beforeGrants]));
  await applyMigrations(scenario);
  assert.deepEqual(await audits(), before.map(({ created_at_ms, ...row }) => ({ ...row, support_grant_id: null, created_at_ms })));
  const [indexes] = await executeSql(scenario, "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'operator_audit_logs' AND sql IS NOT NULL;");
  assert.deepEqual(indexes.results, [{ name: "operator_audit_logs_created_at_idx" }]);

  const view = (type) => audit(`view-${type}`, "target_type, target_id, support_grant_id", `'ops.support_access_grant.view', '${type}', 'run-1', 'grant-1'`);
  await executeSql(scenario, [
    ...["ai_run", "shared_artifact", "organization_settings"].map(view),
    "INSERT INTO operator_audit_logs (id, operator_user_id, action, created_at_ms) VALUES ('list', 'operator-1', 'ops.support_access_grant.list', 6);",
  ].join(" "));
  const bad = (columns, values) => audit("bad", columns, values);
  for (const statement of [
    bad("target_type, target_id", "'ops.support_access_grant.view', 'ai_run', 'run-1'"),
    bad("target_type, target_id, support_grant_id", "'ops.support_access_grant.view', 'ai_run', 'run-1', ' '"),
    bad("target_type, target_id, support_grant_id", "'ops.support_access_grant.view', 'ai_run', NULL, 'grant-1'"),
    bad("target_type, target_id, support_grant_id", "'ops.support_access_grant.view', NULL, 'run-1', 'grant-1'"),
    bad("target_type, target_id, support_grant_id", "'ops.support_access_grant.view', 'conversation', 'run-1', 'grant-1'"),
    bad("target_type, target_id, support_grant_id, reason", "'ops.support_access_grant.view', 'ai_run', 'run-1', 'grant-1', '相談の内容'"),
    bad("support_grant_id", "'ops.support_access_grant.list', 'grant-1'"),
    bad("support_grant_id", "'ops.overview.view', 'grant-1'"),
    bad("target_type, target_id", "'ops.support_access_grant.list', 'ai_run', 'run-1'"),
  ]) await assertRejected(scenario, statement, /CHECK constraint failed/u);

  const columns = ["id", "organization_id", "grantor_user_id", "grantor_member_id", "operator_user_id", "consent_id", "resource_type", "reason", "idempotency_key", "granted_at_ms", "expires_at_ms"];
  const consent = (id, userId) => `INSERT INTO consent_records (id, user_id, purpose, resource_scope, consent_version, recorded_at_ms) VALUES ('${id}', '${userId}', 'support_view', '${id}', 'v1', 1);`;
  const valid = { id: "'grant-1'", organization_id: "'org-1'", grantor_user_id: "'user-1'", grantor_member_id: "'member-1'", operator_user_id: "'operator-1'", consent_id: "'consent-1'", resource_type: "'ai_run'", reason: "'相談'", idempotency_key: "'support-key-0001'", granted_at_ms: "10", expires_at_ms: "20" };
  const insert = (overrides = {}) => `INSERT INTO support_access_grants (${columns.join(", ")}) VALUES (${columns.map((column) => ({ ...valid, ...overrides })[column]).join(", ")});`;
  const resource = (grantId, resourceId) => `INSERT INTO support_access_grant_resources (grant_id, resource_id) VALUES ('${grantId}', '${resourceId}');`;
  const second = { id: "'grant-2'", organization_id: "'org-2'", grantor_user_id: "'user-2'", consent_id: "'consent-2'" };
  await executeSql(scenario, [
    consent("consent-1", "user-1"), consent("consent-2", "user-2"), consent("consent-3", "user-2"),
    insert(), resource("grant-1", "run-1"), resource("grant-1", "run-2"), insert(second), resource("grant-2", "run-1"),
  ].join(" "));
  const third = { ...second, id: "'grant-3'", consent_id: "'consent-3'", idempotency_key: "'support-key-0003'" };
  for (const statement of [
    insert({ ...third, consent_id: "'consent-1'" }),
    insert({ ...third, idempotency_key: "'support-key-0001'" }),
    insert({ ...third, consent_id: "'missing'" }),
    insert({ ...third, operator_user_id: "'missing'" }),
    insert({ ...third, resource_type: "'conversation'" }),
    insert({ ...third, reason: "' 相談'" }),
    insert({ ...third, reason: "''" }),
    insert({ ...third, reason: `'${"あ".repeat(501)}'` }),
    insert({ ...third, idempotency_key: "'short'" }),
    insert({ ...third, grantor_member_id: "' '" }),
    insert({ ...third, expires_at_ms: "10" }),
    insert({ ...third, granted_at_ms: "-1" }),
    insert({ ...third, granted_at_ms: "1.5" }),
    resource("grant-1", "run-1"),
    resource("grant-1", ""),
    resource("missing", "run-1"),
  ]) await assertRejected(scenario, statement, /constraint failed/u);

  await executeSql(scenario, "DELETE FROM user WHERE id = 'user-1';");
  assert.deepEqual(await grantedResources(scenario), [{ grant_id: "grant-2", resource_id: "run-1" }], "許可した人を消すと、許可も対象も消える");
  await executeSql(scenario, "DELETE FROM organization WHERE id = 'org-2';");
  assert.deepEqual(await grantedResources(scenario), []);
});

test("support grants and what they show survive the reason migration, and afterwards a reason can be erased but never left blank", async (t) => {
  const beforeErasure = migrationNames.indexOf("0044_support-grant-reason-retention.sql");
  const scenario = await createMigratedScenario(t, beforeErasure);
  const grants = async () => (await executeSql(scenario, "SELECT * FROM support_access_grants ORDER BY id;"))[0].results;
  const indexes = async () => (await executeSql(scenario, "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'support_access_grants' AND sql IS NOT NULL ORDER BY name;"))[0].results.map(({ name }) => name);
  const setReason = (value) => `UPDATE support_access_grants SET reason = ${value} WHERE id = 'grant-1';`;
  await executeSql(scenario, [
    "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('user-1', 'One', 'one@example.test', 1, 1, 1), ('operator-1', 'Op', 'op@example.test', 1, 1, 1);",
    "INSERT INTO organization (id, name, slug, created_at) VALUES ('org-1', 'One', 'one', 1);",
    "INSERT INTO consent_records (id, user_id, purpose, resource_scope, consent_version, recorded_at_ms) VALUES ('consent-1', 'user-1', 'support_view', 'grant-1', 'v1', 1), ('consent-2', 'user-1', 'support_view', 'grant-2', 'v1', 1);",
    `INSERT INTO support_access_grants (id, organization_id, grantor_user_id, grantor_member_id, operator_user_id, consent_id, resource_type, reason, idempotency_key, granted_at_ms, expires_at_ms)
      VALUES ('grant-1', 'org-1', 'user-1', 'member-1', 'operator-1', 'consent-1', 'ai_run', '相談1', 'support-key-0001', 10, 20), ('grant-2', 'org-1', 'user-1', 'member-1', 'operator-1', 'consent-2', 'shared_artifact', '相談2', 'support-key-0002', 10, 20);`,
    "INSERT INTO support_access_grant_resources (grant_id, resource_id) VALUES ('grant-1', 'run-1'), ('grant-1', 'run-2'), ('grant-2', 'share-1');",
  ].join(" "));
  const before = { grants: await grants(), shown: await grantedResources(scenario), indexes: await indexes() };
  assert.deepEqual([before.grants.length, before.shown.length], [2, 3]);
  await assertRejected(scenario, setReason("NULL"), /NOT NULL constraint failed/u);

  copyFileSync(path.join(trackedMigrations, migrationNames[beforeErasure]), path.join(scenario.migrations, migrationNames[beforeErasure]));
  await applyMigrations(scenario);
  assert.deepEqual({ grants: await grants(), shown: await grantedResources(scenario) }, { grants: before.grants, shown: before.shown });
  assert.deepEqual(await indexes(), [...before.indexes, "support_access_grants_reason_expiry_idx"].sort());

  for (const refused of ["''", "' '", "' 相談'", `'${"あ".repeat(501)}'`]) await assertRejected(scenario, setReason(refused), /CHECK constraint failed/u);
  await executeSql(scenario, setReason("NULL"));
  assert.deepEqual((await grants()).map(({ id, reason }) => [id, reason]), [["grant-1", null], ["grant-2", "相談2"]]);
  await executeSql(scenario, "DELETE FROM support_access_grants WHERE id = 'grant-1';");
  assert.deepEqual(await grantedResources(scenario), [{ grant_id: "grant-2", resource_id: "share-1" }], "許可を消すと、作り直した表でも対象が消える");
});

test("AI key rows hold one key per garden and provider, reject malformed ciphertext, states and times, and outlive the owner who registered them", async (t) => {
  const scenario = await createMigratedScenario(t);
  const columns = ["id", "organization_id", "provider", "ciphertext", "iv", "key_version", "status", "state_version", "registered_by_user_id", "registered_at_ms", "confirmed_at_ms", "paid_key_confirmed_at_ms", "last_failure_kind", "last_failure_at_ms"];
  const valid = { id: "'key-1'", organization_id: "'org-1'", provider: "'anthropic'", ciphertext: "'Y2lwaGVydGV4dGNpcGhlcnRleHQ='", iv: "'aXZpdml2aXZpdml2'", key_version: "1", status: "'usable'", state_version: "1", registered_by_user_id: "'user-1'", registered_at_ms: "10", confirmed_at_ms: "10", paid_key_confirmed_at_ms: "NULL", last_failure_kind: "NULL", last_failure_at_ms: "NULL" };
  const insert = (overrides) => `INSERT INTO organization_ai_credentials (${columns.join(", ")}) VALUES (${columns.map((column) => ({ ...valid, ...overrides })[column]).join(", ")});`;
  const google = { provider: "'google'", paid_key_confirmed_at_ms: "10" };
  await executeSql(scenario, [
    "INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES ('user-1', 'One', 'one@example.test', 1, 1, 1);",
    "INSERT INTO organization (id, name, slug, created_at) VALUES ('org-1', 'One', 'one', 1), ('org-2', 'Two', 'two', 1);",
    insert({}),
    insert({ ...google, id: "'key-2'", status: "'needs_check'", last_failure_kind: "'key_rejected'", last_failure_at_ms: "11" }),
    "INSERT INTO ai_key_attempt_limits VALUES ('password', '" + "a".repeat(64) + "', 0, 0);",
  ].join(" "));

  const rejected = [
    insert({ id: "'same-slot'" }),
    ...[
      { organization_id: "'missing'" }, { id: "' '" }, { provider: "'openai'" }, { ciphertext: "'short'" }, { ciphertext: "'plain text key with spaces here'" },
      { iv: "'dG9vc2hvcnQ='" }, { iv: "'aXZpdml2aXZpdml='" }, { key_version: "0" }, { key_version: "1.5" }, { status: "'unregistered'" }, { state_version: "0" },
      { confirmed_at_ms: "9" }, { paid_key_confirmed_at_ms: "10" }, { ...google, paid_key_confirmed_at_ms: "NULL" },
      { last_failure_kind: "'key_rejected'" }, { last_failure_at_ms: "11" }, { last_failure_kind: "'key_rejected'", last_failure_at_ms: "-1" }, { registered_at_ms: "-1" }, { ...google, paid_key_confirmed_at_ms: "-1" }, { last_failure_kind: "'other'", last_failure_at_ms: "11" },
    ].map((overrides) => insert({ id: "'bad'", organization_id: "'org-2'", ...overrides })),
    "INSERT INTO ai_key_attempt_limits VALUES ('password', '" + "b".repeat(64) + "', -1, 1);",
    "INSERT INTO ai_key_attempt_limits VALUES ('other', '" + "a".repeat(64) + "', 0, 1);",
    "INSERT INTO ai_key_attempt_limits VALUES ('password', 'user-1', 0, 1);",
    "INSERT INTO ai_key_attempt_limits VALUES ('password', '" + "b".repeat(64) + "', 0, -1);",
  ];
  for (const statement of rejected) {
    await assertRejected(scenario, statement, /constraint failed/u);
  }

  await executeSql(scenario, "DELETE FROM user WHERE id = 'user-1';");
  assert.deepEqual((await executeSql(scenario, "SELECT id, registered_by_user_id FROM organization_ai_credentials ORDER BY id;"))[0].results, [
    { id: "key-1", registered_by_user_id: null }, { id: "key-2", registered_by_user_id: null },
  ]);
  await executeSql(scenario, "DELETE FROM organization WHERE id = 'org-1';");
  assert.equal((await executeSql(scenario, "SELECT COUNT(*) AS count FROM organization_ai_credentials;"))[0].results[0].count, 0);
});

test("Cost line rows hold one pair per garden, keep the warning at or below the stop line, never drop the stop line, and leave with the garden", async (t) => {
  const scenario = await createMigratedScenario(t);
  const insert = (organizationId, warningJpy, stopJpy, version = 1, updatedAtMs = 1) =>
    `INSERT INTO organization_cost_lines (organization_id, warning_jpy, stop_jpy, version, updated_at_ms) VALUES (${[organizationId, warningJpy, stopJpy, version, updatedAtMs].join(", ")});`;
  await executeSql(scenario, [
    "INSERT INTO organization (id, name, slug, created_at) VALUES ('org-1', 'One', 'one', 1), ('org-2', 'Two', 'two', 1), ('org-3', 'Three', 'three', 1);",
    insert("'org-1'", 1, 1), insert("'org-2'", 10_000, 10_000, 7, 0),
  ].join(" "));
  const rejected = [
    insert("'org-1'", 1, 2), insert("'missing'", 1, 2),
    ...[[0, 1], [-1, 1], [2, 1], [1, 10_001], [1, 1.5], [0.5, 1], [1, "NULL"], ["NULL", 1], [1, "'many'"], [1, 1, 0], [1, 1, 1.5], [1, 1, 1, -1]].map((values) => insert("'org-3'", ...values)),
  ];
  for (const statement of rejected) {
    await assertRejected(scenario, statement, /constraint failed/u);
  }
  await executeSql(scenario, "DELETE FROM organization WHERE id = 'org-1';");
  assert.deepEqual((await executeSql(scenario, "SELECT organization_id, stop_jpy FROM organization_cost_lines;"))[0].results, [{ organization_id: "org-2", stop_jpy: 10_000 }]);
});
