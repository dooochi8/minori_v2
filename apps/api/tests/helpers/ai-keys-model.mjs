import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import { planReapply } from "../../../../scripts/recovery-reapply.mjs";
import { SESSION_ABSOLUTE_MS, SESSION_IDLE_MS } from "../../dist/domain/session-deadlines.js";
import {
  claimAiKeyPermissionCheck,
  clearAiKeyFailure,
  commitAiKeyDeletion,
  commitAiKeyRecheck,
  commitAiKeyReencryption,
  commitAiKeyRegistration,
  recordAiKeyFailure,
  usableAiKeyGuardStatement,
} from "../../dist/domain/ai-keys/credentials.js";

const DRIZZLE = new URL("../../../../packages/db/drizzle/", import.meta.url);
const NOW = 1_800_000_000_000;
const LOADED = NOW - 1_000;
const LOADED_FAILURE = { kind: "model_unavailable", atMs: LOADED - 1 };
const RECOVERY_WINDOW = { restorePointMs: NOW - 3_600_000, incidentMs: NOW };
const GARDEN = "garden-model";
const OTHER_GARDEN = "garden-other";
const ACTOR = { sessionId: "session-owner", userId: "user-owner", organizationId: GARDEN };
const PROVIDER = "anthropic";
const KEY_VERSIONS = [1, 2];
export const QUICK_LIMITS = Object.freeze({ issued: 2, stateVersion: 3, tickets: 2 });
export const FULL_LIMITS = Object.freeze({ issued: 3, stateVersion: 4, tickets: 2 });

function migratedDatabase() {
  const database = new DatabaseSync(":memory:");
  const journal = JSON.parse(readFileSync(new URL("meta/_journal.json", DRIZZLE), "utf8"));
  for (const { tag } of journal.entries) database.exec(readFileSync(new URL(`${tag}.sql`, DRIZZLE), "utf8"));
  const insert = (table, row) => database.prepare(`INSERT INTO ${table} (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`).run(...Object.values(row));
  insert("user", { id: ACTOR.userId, name: "owner", email: "owner@example.test", email_verified: 1, created_at: NOW, updated_at: NOW });
  database.prepare("INSERT OR IGNORE INTO user_account_states (user_id, status, created_at_ms, updated_at_ms) VALUES (?, 'active', ?, ?)").run(ACTOR.userId, NOW, NOW);
  insert("session", { id: ACTOR.sessionId, user_id: ACTOR.userId, token: "model", expires_at: NOW + 1, created_at: NOW, updated_at: NOW });
  for (const id of [GARDEN, OTHER_GARDEN]) {
    insert("organization", { id, name: id, slug: id, created_at: NOW });
    insert("organization_states", { organization_id: id, status: "active", version: 1, created_at_ms: NOW, updated_at_ms: NOW });
  }
  insert("member", { id: "member-owner", organization_id: GARDEN, user_id: ACTOR.userId, role: "owner", created_at: NOW });
  insert("membership_states", { member_id: "member-owner", organization_id: GARDEN, user_id: ACTOR.userId, status: "active", version: 1, created_at_ms: NOW, updated_at_ms: NOW });
  return database;
}

export const ACTOR_CONDITIONS = {
  valid: [],
  demoted: ["UPDATE member SET role = 'admin'"],
  suspended_member: ["UPDATE membership_states SET status = 'suspended'"],
  suspended_account: ["UPDATE user_account_states SET status = 'suspended'"],
  unverified: ["UPDATE user SET email_verified = 0"],
  expired: [`UPDATE session SET expires_at = ${NOW}`],
  idle: [`UPDATE session SET updated_at = ${NOW - SESSION_IDLE_MS}`],
  too_old: [`UPDATE session SET created_at = ${NOW - SESSION_ABSOLUTE_MS}`],
  suspended_garden: [`UPDATE organization_states SET status = 'suspended' WHERE organization_id = '${GARDEN}'`],
};

const RESET_CONDITIONS = [
  "UPDATE member SET role = 'owner'",
  "UPDATE membership_states SET status = 'active'",
  "UPDATE user_account_states SET status = 'active'",
  "UPDATE user SET email_verified = 1",
  `UPDATE session SET expires_at = ${NOW + 1}, updated_at = ${NOW}, created_at = ${NOW}`,
  "UPDATE organization_states SET status = 'active'",
];

function asD1(database, rewriteSql) {
  const run = ({ text, values }) => {
    const statement = database.prepare(text);
    if (statement.columns().length > 0) return { success: true, results: statement.all(...values), meta: { changes: 0 } };
    return { success: true, results: [], meta: { changes: Number(statement.run(...values).changes) } };
  };
  const prepared = (text, values = []) => ({ text, values, bind: (...bound) => prepared(text, bound), run: async () => run({ text, values }) });
  return {
    prepare: (text) => prepared(rewriteSql(text)),
    async batch(statements) {
      database.exec("BEGIN");
      try {
        const results = statements.map(run);
        database.exec("COMMIT");
        return results;
      } catch (error) {
        database.exec("ROLLBACK");
        throw error;
      }
    },
  };
}

const sealedFor = (id) => ({ ciphertext: Buffer.from(`sealed for ${id}`.padEnd(24)).toString("base64"), iv: "aXZpdml2aXZpdml2" });
const openedId = (ciphertext) => Buffer.from(ciphertext, "base64").toString().slice("sealed for ".length).trim();

function insertCredential(database, { id, status = "usable", stateVersion = 1, keyVersion = 1, sealedId = id }, organizationId = GARDEN, provider = PROVIDER) {
  const { ciphertext, iv } = sealedFor(sealedId);
  database.prepare(`INSERT INTO organization_ai_credentials
    (id, organization_id, provider, ciphertext, iv, key_version, status, state_version, registered_by_user_id, registered_at_ms, confirmed_at_ms, paid_key_confirmed_at_ms,
      last_failure_kind, last_failure_at_ms)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, organizationId, provider, ciphertext, iv, keyVersion, status, stateVersion, ACTOR.userId, LOADED, LOADED, provider === "google" ? LOADED : null, LOADED_FAILURE.kind, LOADED_FAILURE.atMs);
}

function loadWorld(database, world) {
  database.exec("DELETE FROM organization_ai_credentials; DELETE FROM audit_logs;");
  for (const statement of [...RESET_CONDITIONS, ...ACTOR_CONDITIONS[world.actor]]) database.exec(statement);
  insertCredential(database, { id: "bystander-provider" }, GARDEN, "google");
  insertCredential(database, { id: "bystander-garden" }, OTHER_GARDEN);
  if (world.row !== null) insertCredential(database, world.row);
}

const bystanders = (database) => JSON.stringify(database.prepare("SELECT * FROM organization_ai_credentials WHERE id LIKE 'bystander-%' ORDER BY id").all());

const garden = (database) => database.prepare("SELECT * FROM organization_ai_credentials WHERE id NOT LIKE 'bystander-%'").all();

function readStamps(database) {
  return garden(database).map((row) => ({
    registeredAtMs: row.registered_at_ms,
    confirmedAtMs: row.confirmed_at_ms,
    lastFailure: row.last_failure_kind === null ? null : { kind: row.last_failure_kind, atMs: row.last_failure_at_ms },
    permissionCheckedAtMs: row.permission_checked_at_ms,
  }));
}

function readWorldRow(database) {
  const rows = garden(database);
  if (rows.length > 1) throw new Error("同じ園と事業者に2行ある");
  if (rows.length === 0) return null;
  const [row] = rows;
  return { id: row.id, status: row.status, stateVersion: row.state_version, keyVersion: row.key_version, sealedId: openedId(row.ciphertext) };
}

const COMMITS = {
  register: async (database, { expected, newId, keyVersion }) => await commitAiKeyRegistration(database, {
    actor: ACTOR, provider: PROVIDER, expected, credentialId: newId, sealed: { ...sealedFor(newId), keyVersion }, nowEpochMs: NOW,
  }) !== null,
  recheck: async (database, { expected, outcome }) => await commitAiKeyRecheck(database, { actor: ACTOR, provider: PROVIDER, expected, outcome, nowEpochMs: NOW }) !== null,
  remove: (database, { expected }) => commitAiKeyDeletion(database, { actor: ACTOR, provider: PROVIDER, credentialId: expected.credentialId, nowEpochMs: NOW }),
  failure: async (database, { id, kind }) => {
    await recordAiKeyFailure(database, { credentialId: id, kind, nowEpochMs: NOW });
    return null;
  },
  success: async (database, { id, startedAtMs }) => {
    await clearAiKeyFailure(database, { credentialId: id, startedAtMs });
    return null;
  },
  permission: (database, { id }) => claimAiKeyPermissionCheck(database, { credentialId: id, nowEpochMs: NOW, minimumIntervalMs: 1 }),
  accept: async (database) => {
    try {
      await database.batch([
        usableAiKeyGuardStatement(database, "accept", { organizationId: GARDEN, provider: PROVIDER }),
        database.prepare("DELETE FROM ai_dispatch_transaction_guards WHERE id = ?1").bind("accept"),
      ]);
      return true;
    } catch (error) {
      if (error.message.includes("ai_dispatch_transaction_guards")) return false;
      throw error;
    }
  },
  reencrypt: (database, { id }) => commitAiKeyReencryption(database, { credentialId: id, fromKeyVersion: 1, sealed: { ...sealedFor(id), keyVersion: 2 } }),
};

export function createSqlMachine({ rewriteSql = (text) => text, reapplyAfterRestore = true } = {}) {
  const database = migratedDatabase();
  const restored = migratedDatabase();
  const d1 = asD1(database, rewriteSql);
  const commits = new Map();
  const recoveries = new Map();
  return {
    get sqlCases() {
      return commits.size + recoveries.size;
    },
    async commit(world, operation) {
      const key = JSON.stringify([world, operation]);
      if (!commits.has(key)) {
        loadWorld(database, world);
        const untouched = bystanders(database);
        const applied = await COMMITS[operation.type](d1, operation);
        const audits = database.prepare("SELECT action, actor_user_id, target_id, result FROM audit_logs ORDER BY rowid").all().map((audit) => ({ ...audit }));
        commits.set(key, { applied, row: readWorldRow(database), stamps: readStamps(database), audits, othersChanged: bystanders(database) !== untouched });
      }
      return commits.get(key);
    },
    recover(world, snapshotRow) {
      const key = JSON.stringify([world, snapshotRow]);
      if (!recoveries.has(key)) {
        loadWorld(database, world);
        loadWorld(restored, { ...world, row: snapshotRow });
        if (reapplyAfterRestore) {
          for (const { statements } of planReapply(database, restored, RECOVERY_WINDOW).actions) for (const statement of statements) restored.exec(statement);
        }
        recoveries.set(key, readWorldRow(restored));
      }
      return recoveries.get(key);
    },
  };
}

const mayWrite = (world, type) => world.actor === "valid" || (type === "remove" && world.actor === "suspended_garden");
const slotHolds = (row, expected) => expected === null ? row === null : row?.id === expected.credentialId && row.stateVersion === expected.stateVersion;
const audit = (action, id, { actor = ACTOR.userId, outcome } = {}) => ({
  action: `ai_key.${action}`, actor_user_id: actor, target_id: id, result: JSON.stringify({ provider: PROVIDER, outcome }),
});

export function expectedCommit(world, operation) {
  const { row } = world;
  const stamps = { registeredAtMs: LOADED, confirmedAtMs: LOADED, lastFailure: LOADED_FAILURE, permissionCheckedAtMs: null };
  const refused = { applied: ["failure", "success"].includes(operation.type) ? null : false, row, stamps: row === null ? [] : [stamps], audits: [], othersChanged: false };
  if (operation.type === "register") {
    if (!mayWrite(world, operation.type) || !slotHolds(row, operation.expected)) return refused;
    const id = operation.newId;
    return { ...refused, applied: true, row: { id, status: "usable", stateVersion: 1, keyVersion: operation.keyVersion, sealedId: id }, stamps: [{ registeredAtMs: NOW, confirmedAtMs: NOW, lastFailure: null, permissionCheckedAtMs: null }], audits: [audit(row === null ? "registered" : "replaced", id)] };
  }
  if (operation.type === "recheck") {
    if (!mayWrite(world, operation.type) || !slotHolds(row, operation.expected)) return refused;
    const { outcome } = operation;
    const [status, change] = outcome === "confirmed" ? ["usable", { confirmedAtMs: NOW }] : ["needs_check", { lastFailure: { kind: "key_rejected", atMs: NOW } }];
    return { ...refused, applied: true, row: { ...row, status, stateVersion: row.stateVersion + 1 }, stamps: [{ ...stamps, ...change }], audits: [audit("rechecked", row.id, { outcome })] };
  }
  if (operation.type === "remove") {
    if (!mayWrite(world, operation.type) || row?.id !== operation.expected.credentialId) return refused;
    return { ...refused, applied: true, row: null, stamps: [], audits: [audit("deleted", row.id)] };
  }
  if (operation.type === "failure") {
    if (row?.id !== operation.id || (row.status !== "usable" && operation.kind !== "key_rejected")) return refused;
    const failed = { ...refused, stamps: [{ ...stamps, lastFailure: { kind: operation.kind, atMs: NOW } }] };
    if (operation.kind !== "key_rejected") return failed;
    return { ...failed, row: { ...row, status: "needs_check", stateVersion: row.stateVersion + 1 }, audits: row.status === "usable" ? [audit("marked_needs_check", row.id, { actor: null })] : [] };
  }
  if (operation.type === "accept") return { ...refused, applied: row?.status === "usable" };
  if (operation.type === "success") {
    const clears = row?.id === operation.id && row.status === "usable" && LOADED_FAILURE.atMs < operation.startedAtMs;
    return clears ? { ...refused, stamps: [{ ...stamps, lastFailure: null }] } : refused;
  }
  if (operation.type === "permission") {
    return row?.id === operation.id && row.status === "usable" ? { ...refused, applied: true, stamps: [{ ...stamps, permissionCheckedAtMs: NOW }] } : refused;
  }
  if (row?.id !== operation.id || row.keyVersion !== 1) return refused;
  return { ...refused, applied: true, row: { ...row, keyVersion: 2 } };
}

const INITIAL = {
  world: { row: null, actor: "valid" },
  tickets: [],
  issued: 0,
  gone: [],
  snapshot: { taken: false, row: null },
};

function startTickets(state, limits) {
  const { world: { row }, tickets } = state;
  if (tickets.length >= limits.tickets) return [];
  const expected = row === null ? null : { credentialId: row.id, stateVersion: row.stateVersion };
  const types = ["register", ...(row === null ? [] : ["recheck", "remove"])].filter((type) => mayWrite(state.world, type));
  return types.map((type) => {
    const ticket = { type, expected, startStatus: row?.status ?? null };
    return { label: `${type} を始める`, next: { ...state, tickets: [...tickets, ticket].sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right))) } };
  });
}

function environmentSteps(state) {
  const { world, snapshot } = state;
  const actors = world.actor === "valid" ? Object.keys(ACTOR_CONDITIONS).filter((actor) => actor !== "valid") : ["valid"];
  return [
    ...actors.map((actor) => ({ label: actor, next: { ...state, world: { ...world, actor } } })),
    ...(snapshot.taken ? [] : [{ label: "復元点", next: { ...state, snapshot: { taken: true, row: world.row } } }]),
  ];
}

function violations(state, operation, result, startStatus) {
  const { row } = state.world;
  const found = [];
  const changed = JSON.stringify(result.row) !== JSON.stringify(row);
  const write = ["register", "recheck", "remove"].includes(operation.type);
  if (result.othersChanged) found.push("別の園か別の事業者の行を変えた");
  if (write && !result.applied && (changed || result.audits.length > 0)) found.push("失敗した操作が前のキーか監査を変えた");
  if (write && result.applied && !mayWrite(state.world, operation.type)) found.push(`${state.world.actor} の書き込みが通った`);
  if (write && result.applied && result.audits.length !== 1) found.push("成功した操作の監査が1件でない");
  if (["register", "recheck"].includes(operation.type) && result.applied && !(row?.id === operation.expected?.credentialId && (row?.status ?? null) === startStatus && slotHolds(row, operation.expected))) {
    found.push("始めた後に変わった行へ古い確認の結果を書いた");
  }
  if (operation.type === "remove" && result.applied && row?.id !== operation.expected.credentialId) found.push("無い行の削除を成功にした");
  if (operation.type === "accept" && result.applied && row?.status !== "usable") found.push("使えないキーの園で受け付けた");
  if (operation.type === "failure" && changed && row?.id !== operation.id) found.push("古いキーの遅れた失敗が今のキーを変えた");
  if (result.row !== null && result.row.sealedId !== result.row.id) found.push("別の行の暗号文が入った");
  return found;
}

function afterCommit(state, operation, result, ticketIndex) {
  const issued = operation.type === "register" && result.applied ? state.issued + 1 : state.issued;
  const lost = state.world.row !== null && result.row?.id !== state.world.row.id ? [state.world.row.id] : [];
  return {
    ...state,
    world: { ...state.world, row: result.row },
    tickets: state.tickets.filter((_, index) => index !== ticketIndex),
    issued,
    gone: [...new Set([...state.gone, ...lost])].sort(),
  };
}

function commitOperations(state, limits) {
  const roomForVersion = (state.world.row?.stateVersion ?? 0) < limits.stateVersion;
  const ticketed = state.tickets.flatMap(({ type, expected, startStatus }, ticketIndex) => {
    if (type === "register") return state.issued < limits.issued ? KEY_VERSIONS.map((keyVersion) => ({ operation: { type, expected, newId: `key-${state.issued + 1}`, keyVersion }, startStatus, ticketIndex })) : [];
    if (type === "remove") return [{ operation: { type, expected }, startStatus, ticketIndex }];
    return roomForVersion ? ["confirmed", "rejected"].map((outcome) => ({ operation: { type, expected, outcome }, startStatus, ticketIndex })) : [];
  });
  const issuedIds = Array.from({ length: state.issued }, (_, index) => `key-${index + 1}`);
  const late = issuedIds.flatMap((id) => [
    ...(roomForVersion ? [{ type: "failure", id, kind: "key_rejected" }] : []),
    { type: "failure", id, kind: "billing_blocked" },
    { type: "reencrypt", id },
    { type: "success", id, startedAtMs: LOADED },
    { type: "success", id, startedAtMs: LOADED_FAILURE.atMs },
    { type: "permission", id },
  ]);
  return [...ticketed, ...[...late, { type: "accept" }].map((operation) => ({ operation, startStatus: null, ticketIndex: -1 }))];
}

function describeOperation({ type, expected, outcome, id, kind, keyVersion, startedAtMs }) {
  return [type, keyVersion === undefined ? undefined : `版${keyVersion}`, outcome, kind, startedAtMs, id ?? expected?.credentialId].filter((part) => part !== undefined).join(" ");
}

export async function exploreAiKeyStates(machine, { compareWithReference = false, limits = QUICK_LIMITS } = {}) {
  const parents = new Map([[JSON.stringify(INITIAL), null]]);
  const queue = [INITIAL];
  const pathTo = (key, last) => {
    const labels = [last];
    for (let step = parents.get(key); step !== null; step = parents.get(step.from)) labels.unshift(step.label);
    return labels;
  };
  let transitions = 0;
  for (let index = 0; index < queue.length; index += 1) {
    const state = queue[index];
    const key = JSON.stringify(state);
    const steps = [...startTickets(state, limits), ...environmentSteps(state)];
    for (const { operation, startStatus, ticketIndex } of commitOperations(state, limits)) {
      const label = describeOperation(operation);
      let result;
      try {
        result = await machine.commit(state.world, operation);
      } catch (error) {
        return { violation: `想定外の例外: ${error.message}`, path: pathTo(key, label), states: parents.size, transitions };
      }
      const found = violations(state, operation, result, startStatus);
      if (compareWithReference && JSON.stringify(result) !== JSON.stringify(expectedCommit(state.world, operation))) found.push("SQL の結果が参照モデルと違う");
      if (found.length > 0) return { violation: found[0], path: pathTo(key, label), states: parents.size, transitions };
      steps.push({ label, next: afterCommit(state, operation, result, ticketIndex) });
    }
    if (state.snapshot.taken) {
      const row = machine.recover(state.world, state.snapshot.row);
      const label = "復旧";
      if (row !== null && state.gone.includes(row.id)) return { violation: "消した・差し替えたキーが復旧で戻った", path: pathTo(key, label), states: parents.size, transitions };
      if (row !== null && row.status !== state.world.row?.status) return { violation: "止めたキーが復旧で使える状態に戻った", path: pathTo(key, label), states: parents.size, transitions };
      const lost = state.world.row !== null && row?.id !== state.world.row.id ? [state.world.row.id] : [];
      steps.push({ label, next: { ...state, world: { ...state.world, row }, tickets: [], gone: [...new Set([...state.gone, ...lost])].sort(), snapshot: { taken: false, row: null } } });
    }
    for (const { label, next } of steps) {
      transitions += 1;
      const nextKey = JSON.stringify(next);
      if (parents.has(nextKey)) continue;
      parents.set(nextKey, { from: key, label });
      queue.push(next);
    }
  }
  return { violation: null, states: parents.size, transitions };
}

const USE_KEY = "key-use";
const USE_CLOCK_END = 7;
const USE_CHECK_INTERVAL = 2;
const USE_FAILURES = ["billing_blocked", "permission_denied", "key_rejected"];
const timeAt = (tick) => tick === null ? null : NOW + tick;

function loadUse(database, { status, failure, checkedAt }) {
  database.exec("DELETE FROM organization_ai_credentials; DELETE FROM audit_logs;");
  insertCredential(database, { id: USE_KEY, status });
  database.prepare("UPDATE organization_ai_credentials SET last_failure_kind = ?, last_failure_at_ms = ?, permission_checked_at_ms = ?")
    .run(failure?.kind ?? null, timeAt(failure?.at ?? null), timeAt(checkedAt));
}

function expectedStatus(state, operation) {
  if (operation.type === "recover") return "usable";
  return operation.type === "failure" && operation.kind === "key_rejected" ? "needs_check" : state.stored.status;
}

function readUse(database) {
  const [row] = garden(database);
  return {
    status: row.status,
    failure: row.last_failure_kind === null ? null : { kind: row.last_failure_kind, at: row.last_failure_at_ms - NOW },
    checkedAt: row.permission_checked_at_ms === null ? null : row.permission_checked_at_ms - NOW,
  };
}

const USE_OPERATIONS = {
  failure: (database, { kind }, now) => recordAiKeyFailure(database, { credentialId: USE_KEY, kind, nowEpochMs: timeAt(now) }),
  success: (database, { startedAt }) => clearAiKeyFailure(database, { credentialId: USE_KEY, startedAtMs: timeAt(startedAt) }),
  recover: (database, _operation, now) => commitAiKeyRecheck(database, {
    actor: ACTOR, provider: PROVIDER, expected: { credentialId: USE_KEY, stateVersion: 1 }, outcome: "confirmed", nowEpochMs: timeAt(now),
  }),
  check: (database, _operation, now) => claimAiKeyPermissionCheck(database, { credentialId: USE_KEY, nowEpochMs: timeAt(now), minimumIntervalMs: USE_CHECK_INTERVAL }),
};

function expectedFailure({ stored: { status }, shown }, operation, now) {
  if (operation.type === "failure" && (status === "usable" || operation.kind === "key_rejected")) return { kind: operation.kind, at: now };
  if (operation.type === "success" && status === "usable" && shown !== null && shown.at < operation.startedAt) return null;
  return shown;
}

function findUseViolation(state, operation, granted, stored, shown) {
  if (stored.status !== expectedStatus(state, operation)) return "使える・要確認が、起きたことと合わない";
  if (granted && state.stored.status !== "usable") return "要確認のキーを確かめ直した";
  if (granted && state.grantedAt !== null && state.now - state.grantedAt < USE_CHECK_INTERVAL) return "間隔を空けずに確かめ直した";
  if (operation.type === "check" && !granted && state.stored.status === "usable" && (state.grantedAt === null || state.now - state.grantedAt >= USE_CHECK_INTERVAL)) return "間隔が空いたのに確かめ直さない";
  return JSON.stringify(stored.failure) === JSON.stringify(shown) ? null : "表示する失敗が、最後に起きた失敗と違う";
}

export async function exploreAiKeyUse({ rewriteSql = (text) => text } = {}) {
  const database = migratedDatabase();
  database.prepare("UPDATE session SET expires_at = ?").run(timeAt(USE_CLOCK_END + 1));
  const d1 = asD1(database, rewriteSql);
  const initial = { now: 0, stored: { status: "usable", failure: null, checkedAt: null }, shown: null, grantedAt: null };
  const seen = new Set([JSON.stringify(initial)]);
  const queue = [{ state: initial, path: [] }];
  let transitions = 0;
  for (let index = 0; index < queue.length; index += 1) {
    const { state, path } = queue[index];
    const operations = [
      ...USE_FAILURES.map((kind) => ({ type: "failure", kind })),
      ...Array.from({ length: state.now + 1 }, (_, startedAt) => ({ type: "success", startedAt })),
      { type: "check" },
      ...(state.stored.status === "usable" ? [] : [{ type: "recover" }]),
    ];
    const steps = state.now < USE_CLOCK_END ? [{ label: "時間が進む", next: { ...state, now: state.now + 1 } }] : [];
    for (const operation of operations) {
      loadUse(database, state.stored);
      const granted = await USE_OPERATIONS[operation.type](d1, operation, state.now) === true;
      const stored = readUse(database);
      const shown = expectedFailure(state, operation, state.now);
      const label = `${state.now}: ${Object.values(operation).join(" ")}`;
      const violation = findUseViolation(state, operation, granted, stored, shown);
      if (violation !== null) return { violation, path: [...path, label], states: seen.size, transitions };
      steps.push({ label, next: { ...state, stored, shown, grantedAt: granted ? state.now : state.grantedAt } });
    }
    for (const { label, next } of steps) {
      transitions += 1;
      const key = JSON.stringify(next);
      if (seen.has(key)) continue;
      seen.add(key);
      queue.push({ state: next, path: [...path, label] });
    }
  }
  return { violation: null, states: seen.size, transitions };
}
