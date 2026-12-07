import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { Miniflare } from 'miniflare';
import worker from '../dist/index.js';
import { readBoundedBody } from '../dist/transport/request-body.js';
import { createRetentionRouter } from '../dist/transport/retention/router.js';
import { advanceDueConversationRetentionThenRead, applyDueConversationRetentionChanges, readConversationRetention, retentionExpiry } from '../dist/domain/retention/conversation-retention.js';
import { identifier, joinSql, sql } from '../dist/domain/retention/sql.js';
import { retentionExpiryFromCreatedAt } from '../dist/domain/retention/visibility.js';

const DAY = 86_400_000;
const START = Date.parse('2027-04-01T00:00:00.000Z');
const ORIGIN = 'http://minori.test';
const iso = (ms) => new Date(ms).toISOString();

async function fixture(t) {
  const name = `retention-${crypto.randomUUID()}`;
  const runtime = new Miniflare({ workers: [{ config: { name, type: 'worker', compatibilityDate: '2026-09-22', manifest: { mainModule: 'index.js', modulesRoot: process.cwd(), modules: { 'index.js': { type: 'esm', contents: "export default {fetch(){return new Response('ok')}}" } } }, env: { DB: { type: 'd1', name } } } }] });
  t.after(() => runtime.dispose());
  const db = await runtime.getD1Database('DB');
  const directory = new URL('../../../packages/db/drizzle/', import.meta.url);
  for (const file of (await readdir(directory)).filter((n) => n.endsWith('.sql')).sort()) {
    const sql = await readFile(new URL(file, directory), 'utf8');
    for (const statement of sql.split('--> statement-breakpoint')) if (statement.trim()) await db.prepare(statement).run();
  }
  await db.prepare("INSERT INTO organization (id,name,slug,created_at) VALUES ('garden-a','園','garden-a',?)").bind(START).run();
  await db.prepare("INSERT INTO organization_states (organization_id,status,version,created_at_ms,updated_at_ms) VALUES ('garden-a','active',1,?,?)").bind(START, START).run();
  for (const [id, role] of [['owner', 'owner'], ['admin', 'admin'], ['member', 'member'], ['outsider', null]]) {
    await db.prepare('INSERT INTO user (id,name,email,email_verified,created_at,updated_at) VALUES (?,?,?,1,?,?)').bind(id, id, `${id}@example.test`, START, START).run();
    await db.prepare("INSERT OR IGNORE INTO user_account_states (user_id,status,version,created_at_ms,updated_at_ms) VALUES (?,'active',1,?,?)").bind(id, START, START).run();
    await db.prepare('INSERT INTO session (id,expires_at,token,created_at,updated_at,user_id) VALUES (?,?,?,?,?,?)').bind(`session-${id}`, START + 60000, `token-${id}`, START, START, id).run();
    if (role === null) continue;
    await db.prepare("INSERT INTO member (id,organization_id,user_id,role,created_at) VALUES (?,'garden-a',?,?,?)").bind(`member-${id}`, id, role, START).run();
    await db.prepare("INSERT INTO membership_states (member_id,organization_id,user_id,status,version,created_at_ms,updated_at_ms) VALUES (?,'garden-a',?,'active',1,?,?)").bind(`member-${id}`, id, START, START).run();
  }
  let now = START;
  let actor = 'owner';
  const router = createRetentionRouter({
    getVerifiedSession: async () => ({ sessionId: `session-${actor}`, userId: actor }),
    isTrustedOrigin: (request) => request.headers.get('origin') === ORIGIN,
    readBody: (request) => readBoundedBody(request, 4096),
    now: () => now,
  });
  async function call(path, { method = 'GET', body, key, origin = ORIGIN } = {}) {
    const headers = { origin };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (key) headers['idempotency-key'] = key;
    const response = await router.request(new Request(`${ORIGIN}/organizations/garden-a${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), undefined, { DB: db });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return { status: response.status, body: await response.json() };
  }
  async function setNow(value) {
    now = value;
    await db.prepare('UPDATE session SET created_at = ?, updated_at = ?, expires_at = ?').bind(value - 1000, value - 1000, value + 60000).run();
  }
  async function seedRun(id, createdAt) {
    const created = iso(createdAt);
    const expires = iso(createdAt + 365 * DAY);
    await db.prepare("INSERT INTO ai_runs (id,organization_id,user_id,feature_id,operation,idempotency_key,payload_fingerprint,status,settlement_status,result_reference,created_at,updated_at) VALUES (?,'garden-a','member','mail','run',?,'fingerprint','succeeded','settled',?,?,?)").bind(id, `key-${id}`, `result-${id}`, created, created).run();
    await db.prepare("INSERT INTO ai_run_inputs (run_id,organization_id,user_id,input_json,retention_expires_at,created_at) VALUES (?,'garden-a','member','{}',?,?)").bind(id, expires, created).run();
    await db.prepare("INSERT INTO ai_run_results (run_id,organization_id,user_id,result_reference,content,retention_expires_at,created_at) VALUES (?,'garden-a','member',?,'本文',?,?)").bind(id, `result-${id}`, expires, created).run();
  }
  return { db, call, setNow, seedRun, setActor: (id) => { actor = id; }, now: () => now };
}

const expiry = async (db, table, column, id) => (await db.prepare(`SELECT retention_expires_at FROM ${table} WHERE ${column} = ?`).bind(id).first()).retention_expires_at;

test('ownerだけが保持期間の変更を予約・取消でき、admin・member・園外はAPIで拒否される', async (t) => {
  const f = await fixture(t);
  const initial = await f.call('/retention-policy');
  assert.equal(initial.status, 200);
  assert.deepEqual(initial.body, { organization_id: 'garden-a', data_type: 'conversation', days: 365, options: [30, 90, 180, 365, 730], pending: null, can_change: true });
  for (const role of ['admin', 'member']) {
    f.setActor(role);
    const read = await f.call('/retention-policy');
    assert.equal(read.status, 200);
    assert.equal(read.body.can_change, false);
    assert.equal((await f.call('/retention-policy/preview', { method: 'POST', key: `preview-${role}-key-0001`, body: { data_type: 'conversation', days: 30 } })).status, 403);
    const denied = await f.call('/retention-policy', { method: 'PATCH', key: `change-${role}-key-00001`, body: { data_type: 'conversation', days: 30 } });
    assert.equal(denied.status, 403);
    assert.equal(denied.body.code, 'RETENTION_OWNER_REQUIRED');
    assert.equal((await f.call('/retention-policy/pending', { method: 'DELETE', key: `cancel-${role}-key-00001` })).status, 403);
  }
  f.setActor('outsider');
  assert.equal((await f.call('/retention-policy')).status, 404);
  assert.equal((await f.call('/retention-policy', { method: 'PATCH', key: 'change-outsider-key-01', body: { data_type: 'conversation', days: 30 } })).status, 404);
  f.setActor('owner');
  assert.equal((await f.db.prepare('SELECT COUNT(*) AS count FROM organization_retention_policies').first()).count, 0);
  assert.equal((await f.db.prepare('SELECT COUNT(*) AS count FROM audit_logs').first()).count, 0);
  assert.equal((await f.db.prepare('SELECT COUNT(*) AS count FROM tenant_transaction_guards').first()).count, 0);
});

test('入力・送信元・Idempotency-Keyを境界で検査する', async (t) => {
  const f = await fixture(t);
  const patch = (body, key = 'change-input-key-0001', origin = ORIGIN) => f.call('/retention-policy', { method: 'PATCH', key, body, origin });
  assert.equal((await patch({ data_type: 'conversation', days: 30 }, null)).status, 400);
  assert.equal((await patch({ data_type: 'conversation', days: 30 }, 'short')).status, 400);
  assert.equal((await patch({ data_type: 'conversation', days: 30 }, 'change-input-key-0001', 'http://other.test')).status, 403);
  assert.equal((await patch({ data_type: 'conversation', days: 31 })).body.code, 'RETENTION_DAYS_NOT_ALLOWED');
  assert.equal((await patch({ data_type: 'conversation', days: '30' })).body.code, 'RETENTION_DAYS_NOT_ALLOWED');
  assert.equal((await patch({ data_type: 'audio', days: 30 })).body.code, 'RETENTION_DATA_TYPE_UNSUPPORTED');
  assert.equal((await patch({ data_type: 'unknown', days: 30 })).body.code, 'INVALID_REQUEST');
  assert.equal((await patch({ data_type: 'conversation', days: 30, extra: true })).body.code, 'INVALID_REQUEST');
  assert.equal((await patch({ data_type: 'conversation', days: 365 })).body.code, 'RETENTION_UNCHANGED');
  assert.equal((await f.call('/retention-policy/pending', { method: 'DELETE', key: 'cancel-input-key-0001', body: {} })).status, 400);
  assert.equal((await f.call('/retention-policy', { origin: 'http://other.test' })).status, 403);
});

test('短縮はpreviewで件数と発効日を示し、7日後の境界で既存データへ適用する', async (t) => {
  const f = await fixture(t);
  await f.seedRun('run-old', START - 100 * DAY);
  await f.seedRun('run-recent', START - 10 * DAY);
  await f.seedRun('run-new', START - DAY);
  await f.db.prepare("INSERT INTO drafts (id,run_id,organization_id,user_id,artifact_id,feature_id,text,retention_expires_at,created_at,updated_at) VALUES ('draft-old','run-old','garden-a','member','result-run-old','mail','{}',?,?,?)")
    .bind(iso(START + 265 * DAY), iso(START - 100 * DAY), iso(START - 100 * DAY)).run();
  await f.db.prepare("INSERT INTO shared_artifacts (id,organization_id,author_user_id,author_member_id,feature_id,visibility,status,text,created_at,retention_expires_at) VALUES ('share-recent','garden-a','member','member-member','mail','organization','active','{}',?,?)")
    .bind(iso(START - 10 * DAY), iso(START + 355 * DAY)).run();

  const preview = await f.call('/retention-policy/preview', { method: 'POST', key: 'preview-short-key-0001', body: { data_type: 'conversation', days: 30 } });
  assert.equal(preview.status, 200);
  assert.deepEqual(preview.body, { affected_count: 5, immediate_count: 2, effective_at: iso(START + 7 * DAY) });
  assert.deepEqual((await f.call('/retention-policy/preview', { method: 'POST', key: 'preview-long-key-00001', body: { data_type: 'conversation', days: 730 } })).body,
    { affected_count: 5, immediate_count: 0, effective_at: iso(START + 7 * DAY) }, '延長も既存データへの影響を返す');

  const change = await f.call('/retention-policy', { method: 'PATCH', key: 'change-short-key-00001', body: { data_type: 'conversation', days: 30 } });
  assert.equal(change.status, 200);
  assert.deepEqual(change.body, { effective_at: iso(START + 7 * DAY), affected_count: 5 });
  assert.deepEqual(await f.call('/retention-policy', { method: 'PATCH', key: 'change-short-key-00001', body: { data_type: 'conversation', days: 30 } }), change, '同じキーの再送は同じ応答');
  assert.equal((await f.call('/retention-policy', { method: 'PATCH', key: 'change-short-key-00001', body: { data_type: 'conversation', days: 90 } })).body.code, 'IDEMPOTENCY_PAYLOAD_CONFLICT');
  assert.equal((await f.call('/retention-policy', { method: 'PATCH', key: 'change-other-key-00001', body: { data_type: 'conversation', days: 90 } })).body.code, 'RETENTION_CHANGE_PENDING');
  const pending = (await f.call('/retention-policy')).body;
  assert.equal(pending.days, 365);
  assert.deepEqual(pending.pending, { days: 30, effective_at: iso(START + 7 * DAY), requested_at: iso(START) });

  await f.setNow(START + 7 * DAY - 1);
  assert.equal((await f.call('/retention-policy')).body.pending.days, 30, '発効の1ms前はまだ予約中');
  assert.equal(await expiry(f.db, 'ai_run_results', 'run_id', 'run-old'), iso(START + 265 * DAY));

  await f.setNow(START + 7 * DAY);
  const applied = (await f.call('/retention-policy')).body;
  assert.equal(applied.days, 30);
  assert.equal(applied.pending, null);
  for (const table of ['ai_run_inputs', 'ai_run_results']) {
    assert.equal(await expiry(f.db, table, 'run_id', 'run-old'), iso(START - 70 * DAY));
    assert.equal(await expiry(f.db, table, 'run_id', 'run-recent'), iso(START + 20 * DAY));
    assert.equal(await expiry(f.db, table, 'run_id', 'run-new'), iso(START + 29 * DAY));
  }
  assert.equal(await expiry(f.db, 'drafts', 'id', 'draft-old'), iso(START - 70 * DAY));
  assert.equal(await expiry(f.db, 'shared_artifacts', 'id', 'share-recent'), iso(START + 20 * DAY));
  assert.equal((await advanceDueConversationRetentionThenRead(f.db, 'garden-a', f.now())).days, 30, '再適用しても同じ状態');

  const audits = (await f.db.prepare("SELECT actor_user_id, action, target_type, target_id, result FROM audit_logs ORDER BY created_at_ms, action").all()).results;
  assert.deepEqual(audits.map((row) => [row.action, row.actor_user_id]), [['retention.change_scheduled', 'owner'], ['retention.change_applied', null]]);
  for (const row of audits) {
    assert.equal(row.target_type, 'organization_retention_policy');
    assert.equal(row.target_id, 'garden-a');
    assert.ok(!row.result.includes('本文'));
    assert.deepEqual(Object.keys(JSON.parse(row.result)).filter((key) => ['text', 'content', 'input_json'].includes(key)), []);
  }
  assert.equal(JSON.parse(audits[0].result).affected_count, 5);
  assert.equal((await f.db.prepare('SELECT COUNT(*) AS count FROM tenant_transaction_guards').first()).count, 0);
});

test('延長は削除済み・期限切れのデータを復活させず、発効前の取消は保持期間を変えない', async (t) => {
  const f = await fixture(t);
  await f.seedRun('run-old', START - 100 * DAY);
  assert.equal((await f.call('/retention-policy', { method: 'PATCH', key: 'change-to-30-key-0001', body: { data_type: 'conversation', days: 30 } })).status, 200);
  await f.setNow(START + 7 * DAY);
  assert.equal((await f.call('/retention-policy')).body.days, 30);
  await f.db.prepare("DELETE FROM ai_run_inputs WHERE run_id = 'run-old'").run();
  const shortened = await expiry(f.db, 'ai_run_results', 'run_id', 'run-old');

  assert.equal((await f.call('/retention-policy', { method: 'PATCH', key: 'change-to-365-key-001', body: { data_type: 'conversation', days: 365 } })).body.affected_count, 0);
  await f.setNow(START + 14 * DAY);
  assert.equal((await f.call('/retention-policy')).body.days, 365);
  assert.equal(await expiry(f.db, 'ai_run_results', 'run_id', 'run-old'), shortened, '延長で期限切れの結果を戻さない');
  assert.equal((await f.db.prepare("SELECT COUNT(*) AS count FROM ai_run_inputs WHERE run_id = 'run-old'").first()).count, 0, '削除済みの入力は戻らない');

  assert.equal((await f.call('/retention-policy', { method: 'PATCH', key: 'change-to-90-key-0001', body: { data_type: 'conversation', days: 90 } })).status, 200);
  await f.setNow(START + 20 * DAY);
  const cancelled = await f.call('/retention-policy/pending', { method: 'DELETE', key: 'cancel-pending-key-001' });
  assert.deepEqual(cancelled, { status: 200, body: { cancelled: true } });
  assert.deepEqual(await f.call('/retention-policy/pending', { method: 'DELETE', key: 'cancel-pending-key-001' }), cancelled, '取消の再送も同じ応答');
  assert.deepEqual((await f.call('/retention-policy/pending', { method: 'DELETE', key: 'cancel-pending-key-002' })).body, { cancelled: false });
  await f.setNow(START + 30 * DAY);
  const after = (await f.call('/retention-policy')).body;
  assert.equal(after.days, 365);
  assert.equal(after.pending, null);
  const actions = (await f.db.prepare('SELECT action FROM audit_logs ORDER BY created_at_ms, action').all()).results.map((row) => row.action);
  assert.deepEqual(actions, ['retention.change_scheduled', 'retention.change_applied', 'retention.change_scheduled', 'retention.change_applied', 'retention.change_scheduled', 'retention.change_cancelled']);
});

test('予約中に権限が変わったら変更を確定しない', async (t) => {
  const f = await fixture(t);
  const database = {
    prepare: (sql) => f.db.prepare(sql),
    async batch(statements) {
      await f.db.prepare("UPDATE member SET role = 'admin' WHERE id = 'member-owner'").run();
      return f.db.batch(statements);
    },
  };
  const router = createRetentionRouter({
    getVerifiedSession: async () => ({ sessionId: 'session-owner', userId: 'owner' }),
    isTrustedOrigin: () => true,
    readBody: (request) => readBoundedBody(request, 4096),
    now: () => START,
  });
  const response = await router.request(new Request(`${ORIGIN}/organizations/garden-a/retention-policy`, {
    method: 'PATCH', headers: { origin: ORIGIN, 'content-type': 'application/json', 'idempotency-key': 'change-race-key-00001' },
    body: JSON.stringify({ data_type: 'conversation', days: 30 }),
  }), undefined, { DB: database });
  assert.equal(response.status, 409);
  assert.equal((await f.db.prepare('SELECT COUNT(*) AS count FROM organization_retention_policies').first()).count, 0);
  assert.equal((await f.db.prepare('SELECT COUNT(*) AS count FROM audit_logs').first()).count, 0);
});

const auditCount = async (db) => (await db.prepare("SELECT COUNT(*) AS count FROM audit_logs WHERE action = 'retention.change_applied'").first()).count;

test('定期処理は発効前に何もせず、発効時に件数を区切って適用し、再実行しても二重にならない', async (t) => {
  const f = await fixture(t);
  await f.seedRun('run-old', START - 100 * DAY);
  await f.seedRun('run-recent', START - 10 * DAY);
  await f.seedRun('run-new', START - DAY);
  assert.equal((await f.call('/retention-policy', { method: 'PATCH', key: 'cron-short-key-000001', body: { data_type: 'conversation', days: 30 } })).status, 200);

  assert.deepEqual(await applyDueConversationRetentionChanges(f.db, START + 7 * DAY - 1), { applied: 0, rewriting: 0, failed: [], steps: 0 }, '発効前は何もしない');
  assert.equal(await expiry(f.db, 'ai_run_results', 'run_id', 'run-old'), iso(START + 265 * DAY));

  const firstRun = await applyDueConversationRetentionChanges(f.db, START + 7 * DAY, { steps: 2, rows: 1 });
  assert.deepEqual(firstRun, { applied: 0, rewriting: 1, failed: [], steps: 2 }, '上限に達したら残りは次回に回す');
  const policy = await f.db.prepare('SELECT conversation_days, pending_days FROM organization_retention_policies').first();
  assert.deepEqual({ ...policy }, { conversation_days: 365, pending_days: 30 });
  assert.equal(await auditCount(f.db), 0, '書き換えの途中では発効を記録しない');
  const secondRun = await applyDueConversationRetentionChanges(f.db, START + 7 * DAY + 3_600_000);
  assert.deepEqual(secondRun, { applied: 1, rewriting: 0, failed: [], steps: 1 }, '次の回で残りを適用して発効を確定する');
  for (const table of ['ai_run_inputs', 'ai_run_results']) {
    assert.equal(await expiry(f.db, table, 'run_id', 'run-old'), iso(START - 70 * DAY));
    assert.equal(await expiry(f.db, table, 'run_id', 'run-recent'), iso(START + 20 * DAY));
    assert.equal(await expiry(f.db, table, 'run_id', 'run-new'), iso(START + 29 * DAY));
  }
  assert.equal(await auditCount(f.db), 1);

  assert.deepEqual(await applyDueConversationRetentionChanges(f.db, START + 7 * DAY + 7_200_000), { applied: 0, rewriting: 0, failed: [], steps: 0 }, '再実行しても何もしない');
  await f.setNow(START + 8 * DAY);
  const reading = (await f.call('/retention-policy')).body;
  assert.equal(reading.days, 30);
  assert.equal(reading.pending, null);
  assert.equal(await auditCount(f.db), 1, '発効の監査は予約1件につき1回');
  const final = await f.db.prepare('SELECT conversation_days, pending_days, version FROM organization_retention_policies').first();
  assert.deepEqual({ ...final }, { conversation_days: 30, pending_days: null, version: 2 });
});

test('定期処理は1回の上限まで複数の園の予約を適用する', async (t) => {
  const f = await fixture(t);
  await f.db.prepare("INSERT INTO organization (id,name,slug,created_at) VALUES ('garden-b','園B','garden-b',?)").bind(START).run();
  const insertPending = (organization, effectiveAt) => f.db.prepare(`INSERT INTO organization_retention_policies
    (organization_id, conversation_days, pending_days, pending_effective_at, pending_requested_at, pending_requested_by_user_id, version, updated_at)
    VALUES (?, 365, 90, ?, ?, 'owner', 1, ?)`).bind(organization, iso(effectiveAt), iso(effectiveAt - 7 * DAY), iso(effectiveAt - 7 * DAY)).run();
  await insertPending('garden-a', START + 2 * DAY);
  await insertPending('garden-b', START + DAY);
  assert.deepEqual(await applyDueConversationRetentionChanges(f.db, START + 3 * DAY, { steps: 1, rows: 100 }), { applied: 1, rewriting: 0, failed: [], steps: 1 });
  const rows = (await f.db.prepare('SELECT conversation_days FROM organization_retention_policies').all()).results;
  assert.deepEqual(rows.map((row) => row.conversation_days).sort(), [365, 90], '1回の上限で1園だけ進める');
  assert.deepEqual(await applyDueConversationRetentionChanges(f.db, START + 3 * DAY), { applied: 1, rewriting: 0, failed: [], steps: 1 });
  assert.equal(await auditCount(f.db), 2);
});

test('定期処理は1園の失敗を記録して他の園を進め、失敗した園が毎回先頭を占めないよう起動ごとに順番を回す', async (t) => {
  const f = await fixture(t);
  await f.db.prepare("INSERT INTO organization (id,name,slug,created_at) VALUES ('garden-b','園B','garden-b',?)").bind(START).run();
  for (const organization of ['garden-a', 'garden-b']) {
    await f.db.prepare(`INSERT INTO organization_retention_policies
      (organization_id, conversation_days, pending_days, pending_effective_at, pending_requested_at, pending_requested_by_user_id, version, updated_at)
      VALUES (?, 365, 90, ?, ?, 'owner', 1, ?)`).bind(organization, iso(START + DAY), iso(START - 6 * DAY), iso(START - 6 * DAY)).run();
  }
  let failNext = true;
  const flaky = { prepare: (sql) => f.db.prepare(sql), async batch(statements) { if (failNext) { failNext = false; throw new Error('D1 unavailable'); } return f.db.batch(statements); } };
  const report = await applyDueConversationRetentionChanges(flaky, START + DAY);
  assert.equal(report.applied, 1);
  assert.equal(report.failed.length, 1);
  assert.match(report.failed[0].error, /D1 unavailable/);
  const order = async (at) => {
    const seen = [];
    const spy = { prepare: (sql) => f.db.prepare(sql), async batch() { throw new Error('stop'); } };
    const result = await applyDueConversationRetentionChanges(spy, at, { steps: 1, rows: 1 });
    for (const failure of result.failed) seen.push(failure.organizationId);
    return seen;
  };
  await f.db.prepare("UPDATE organization_retention_policies SET conversation_days = 365, pending_days = 90, pending_effective_at = ?, pending_requested_at = ?, pending_requested_by_user_id = 'owner'").bind(iso(START + DAY), iso(START - 6 * DAY)).run();
  const first = await order(START + DAY);
  const next = await order(START + DAY + 3_600_000);
  assert.notDeepEqual(first, next, '次の起動では別の園から始める');
});

test('延長は削除されていないデータの期限を延ばし、削除済み・削除処理中・期限切れのデータは戻さない', async (t) => {
  const f = await fixture(t);
  await f.seedRun('run-live', START - 10 * DAY);
  await f.seedRun('run-expired', START - 400 * DAY);
  const share = (id, status) => f.db.prepare(`INSERT INTO shared_artifacts (id,organization_id,author_user_id,author_member_id,feature_id,visibility,status,text,created_at,retention_expires_at,revoked_at,delete_after)
    VALUES (?,'garden-a','member','member-member','mail','organization',?,'{}',?,?,?,?)`)
    .bind(id, status, iso(START - 10 * DAY), iso(START + 355 * DAY), status === 'active' ? null : iso(START - DAY), status === 'active' ? null : iso(START + DAY)).run();
  await share('share-active', 'active');
  await share('share-revoked', 'revoked');
  await share('share-deleted', 'deleted');

  const preview = await f.call('/retention-policy/preview', { method: 'POST', key: 'preview-extend-key-01', body: { data_type: 'conversation', days: 730 } });
  assert.deepEqual(preview.body, { affected_count: 2, immediate_count: 0, effective_at: iso(START + 7 * DAY) }, '結果1件と有効な共有1件');
  assert.equal((await f.call('/retention-policy', { method: 'PATCH', key: 'extend-730-key-000001', body: { data_type: 'conversation', days: 730 } })).body.affected_count, 2);
  assert.deepEqual(await applyDueConversationRetentionChanges(f.db, START + 7 * DAY), { applied: 1, rewriting: 0, failed: [], steps: 1 });

  for (const table of ['ai_run_inputs', 'ai_run_results']) {
    assert.equal(await expiry(f.db, table, 'run_id', 'run-live'), iso(START + 720 * DAY));
    assert.equal(await expiry(f.db, table, 'run_id', 'run-expired'), iso(START - 35 * DAY), '期限切れは戻さない');
  }
  assert.equal(await expiry(f.db, 'shared_artifacts', 'id', 'share-active'), iso(START + 720 * DAY));
  assert.equal(await expiry(f.db, 'shared_artifacts', 'id', 'share-revoked'), iso(START + 355 * DAY), '削除処理中は延ばさない');
  assert.equal(await expiry(f.db, 'shared_artifacts', 'id', 'share-deleted'), iso(START + 355 * DAY), '削除済みは延ばさない');
  assert.equal(await auditCount(f.db), 1);
});

test('書き換えの途中で利用者のリクエストが来たら、上限つきで続きを適用して発効を確定する', async (t) => {
  const f = await fixture(t);
  await f.seedRun('run-old', START - 100 * DAY);
  await f.seedRun('run-recent', START - 10 * DAY);
  assert.equal((await f.call('/retention-policy', { method: 'PATCH', key: 'request-short-key-001', body: { data_type: 'conversation', days: 30 } })).status, 200);
  assert.deepEqual(await applyDueConversationRetentionChanges(f.db, START + 7 * DAY, { steps: 1, rows: 1 }), { applied: 0, rewriting: 1, failed: [], steps: 1 });
  await f.setNow(START + 7 * DAY);
  const reading = (await f.call('/retention-policy')).body;
  assert.equal(reading.days, 30);
  assert.equal(reading.pending, null);
  assert.equal(await auditCount(f.db), 1);
  assert.equal(await expiry(f.db, 'ai_run_results', 'run_id', 'run-recent'), iso(START + 20 * DAY));
  assert.deepEqual(await applyDueConversationRetentionChanges(f.db, START + 7 * DAY), { applied: 0, rewriting: 0, failed: [], steps: 0 });
  assert.equal(await auditCount(f.db), 1);
});

test('Workers の scheduled ハンドラは期限の来た予約を適用する', async (t) => {
  const f = await fixture(t);
  await f.db.prepare(`INSERT INTO organization_retention_policies
    (organization_id, conversation_days, pending_days, pending_effective_at, pending_requested_at, pending_requested_by_user_id, version, updated_at)
    VALUES ('garden-a', 365, 90, ?, ?, 'owner', 1, ?)`).bind(iso(START + DAY), iso(START - 6 * DAY), iso(START - 6 * DAY)).run();
  const pending = [];
  worker.scheduled({ scheduledTime: START + DAY, cron: '0 * * * *', noRetry() {} }, { DB: f.db }, { waitUntil: (promise) => pending.push(promise), passThroughOnException() {} });
  await Promise.all(pending);
  assert.equal((await f.db.prepare('SELECT conversation_days FROM organization_retention_policies').first()).conversation_days, 90);
  assert.equal(await auditCount(f.db), 1);
});

test('延長は発効から定期処理までの間に期限が来たデータも延ばし、下書きは自身の作成日時から数える', async (t) => {
  const f = await fixture(t);
  await f.seedRun('run-edge', START - 365 * DAY + 7 * DAY + 1_800_000);
  await f.db.prepare("INSERT INTO drafts (id,run_id,organization_id,user_id,artifact_id,feature_id,text,retention_expires_at,created_at,updated_at) VALUES ('draft-late','run-edge','garden-a','member','result-run-edge','mail','{}',?,?,?)")
    .bind(iso(START + 7 * DAY + 1_800_000), iso(START - DAY), iso(START - DAY)).run();
  assert.equal((await f.call('/retention-policy', { method: 'PATCH', key: 'extend-edge-key-00001', body: { data_type: 'conversation', days: 730 } })).body.affected_count, 2);
  assert.deepEqual(await applyDueConversationRetentionChanges(f.db, START + 7 * DAY + 3_600_000), { applied: 1, rewriting: 0, failed: [], steps: 1 });
  assert.equal(await expiry(f.db, 'ai_run_results', 'run_id', 'run-edge'), iso(START + 365 * DAY + 7 * DAY + 1_800_000), '発効の30分後に切れる結果も延びる');
  assert.equal(await expiry(f.db, 'drafts', 'id', 'draft-late'), iso(START + 729 * DAY), '下書きは自身の作成日時＋新しい日数');
});

async function seedManyInputs(db, count, createdAt) {
  const created = iso(createdAt);
  const expires = iso(createdAt + 365 * DAY);
  await db.prepare(`INSERT INTO ai_runs (id,organization_id,user_id,feature_id,operation,idempotency_key,payload_fingerprint,status,settlement_status,result_reference,created_at,updated_at)
    WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?1)
    SELECT 'bulk-' || i, 'garden-a', 'member', 'mail', 'run', 'bulk-key-' || i, 'fingerprint', 'succeeded', 'settled', 'bulk-result-' || i, ?2, ?2 FROM n`).bind(count, created).run();
  await db.prepare(`INSERT INTO ai_run_inputs (run_id,organization_id,user_id,input_json,retention_expires_at,created_at)
    SELECT id, 'garden-a', 'member', '{}', ?1, ?2 FROM ai_runs WHERE id LIKE 'bulk-%'`).bind(expires, created).run();
}

test('上限を超える書き換えの途中は、新しい日数で表示し、変更と取消を409で断り、並行して適用しても発効の監査は1回', async (t) => {
  const f = await fixture(t);
  await seedManyInputs(f.db, 450, START - 100 * DAY);
  assert.equal((await f.call('/retention-policy', { method: 'PATCH', key: 'bulk-short-key-000001', body: { data_type: 'conversation', days: 30 } })).status, 200);
  await f.setNow(START + 7 * DAY);
  const reading = (await f.call('/retention-policy')).body;
  assert.equal(reading.days, 30);
  assert.equal(reading.pending, null);
  assert.equal(await auditCount(f.db), 0, '1回のリクエストでは100件までしか書き換えない');
  assert.equal((await f.db.prepare("SELECT COUNT(*) AS count FROM ai_run_inputs WHERE retention_expires_at = ?").bind(iso(START - 70 * DAY)).first()).count, 100);
  assert.equal((await readConversationRetention(f.db, 'garden-a', START + 7 * DAY)).days, 30);
  const applying = { status: 409, code: 'RETENTION_CHANGE_APPLYING' };
  const changeDuring = await f.call('/retention-policy', { method: 'PATCH', key: 'bulk-other-key-000001', body: { data_type: 'conversation', days: 90 } });
  assert.deepEqual({ status: changeDuring.status, code: changeDuring.body.code }, applying);
  const cancelDuring = await f.call('/retention-policy/pending', { method: 'DELETE', key: 'bulk-cancel-key-00001' });
  assert.deepEqual({ status: cancelDuring.status, code: cancelDuring.body.code }, applying);
  const runs = await Promise.all([
    applyDueConversationRetentionChanges(f.db, START + 7 * DAY + 1),
    applyDueConversationRetentionChanges(f.db, START + 7 * DAY + 2),
  ]);
  assert.ok(runs.every((report) => report.failed.length === 0));
  assert.equal((await f.db.prepare('SELECT conversation_days FROM organization_retention_policies').first()).conversation_days, 30);
  assert.equal((await f.db.prepare("SELECT COUNT(*) AS count FROM ai_run_inputs WHERE retention_expires_at <> ?").bind(iso(START - 70 * DAY)).first()).count, 0);
  assert.equal(await auditCount(f.db), 1);
});

test('利用者のリクエストで書き換えが失敗しても、発効した日数と予約の version を返して処理を止めない', async (t) => {
  const f = await fixture(t);
  await f.seedRun('run-old', START - 100 * DAY);
  assert.equal((await f.call('/retention-policy', { method: 'PATCH', key: 'failing-step-key-0001', body: { data_type: 'conversation', days: 30 } })).status, 200);
  const failing = { prepare: (statement) => f.db.prepare(statement), async batch() { throw new Error('D1 unavailable'); } };
  const warnings = [];
  t.mock.method(console, 'warn', (line) => { warnings.push(JSON.parse(line)); });
  const stamp = await advanceDueConversationRetentionThenRead(failing, 'garden-a', START + 7 * DAY);
  assert.deepEqual(stamp, { days: 30, decidedAt: iso(START + 7 * DAY), expiresAt: iso(START + 37 * DAY) });
  assert.equal(warnings.length, 1);
  assert.equal(warnings[0].event, 'retention.request_step_failed');
  assert.match(warnings[0].error, /D1 unavailable/);
  assert.equal(await expiry(f.db, 'ai_run_inputs', 'run_id', 'run-old'), iso(START + 265 * DAY), '失敗した書き換えは何も変えない');
});

test('予約中の preview は件数を返さず409で断る', async (t) => {
  const f = await fixture(t);
  assert.equal((await f.call('/retention-policy', { method: 'PATCH', key: 'pending-preview-key-01', body: { data_type: 'conversation', days: 90 } })).status, 200);
  const preview = await f.call('/retention-policy/preview', { method: 'POST', key: 'pending-preview-key-02', body: { data_type: 'conversation', days: 30 } });
  assert.deepEqual({ status: preview.status, code: preview.body.code }, { status: 409, code: 'RETENTION_CHANGE_PENDING' });
});

test('新しい行の期限（JS）と既存の行の書き換え（SQL）は同じ日時になる', async (t) => {
  const f = await fixture(t);
  const createdAt = [Date.parse('2027-02-28T23:59:59.999Z'), Date.parse('2028-02-29T12:00:00.000Z'), START];
  for (const created of createdAt) {
    for (const days of [30, 90, 180, 365, 730]) {
      const expression = retentionExpiryFromCreatedAt(sql`${iso(created)}`, days);
      const row = await f.db.prepare(`SELECT ${expression.text} AS expiry`).bind(...expression.bindings).first();
      assert.equal(row.expiry, retentionExpiry(created, days), `${iso(created)} + ${days}日`);
    }
  }
});

test('SQL の断片は値を位置の番号でなく bind で渡し、識別子は名前の形だけを受け付ける', () => {
  const inner = sql`status IN (${joinSql(['active', 'revoked'].map((status) => sql`${status}`), ', ')})`;
  const composed = sql`SELECT 1 FROM ${identifier('shared_artifacts')} WHERE organization_id = ${'garden-a'} AND ${inner} LIMIT ${5}`;
  assert.equal(composed.text, 'SELECT 1 FROM shared_artifacts WHERE organization_id = ? AND status IN (?, ?) LIMIT ?');
  assert.deepEqual(composed.bindings, ['garden-a', 'active', 'revoked', 5]);
  assert.equal(identifier('retention_policy.pending_days').text, 'retention_policy.pending_days');
  assert.throws(() => identifier('drafts; DROP TABLE drafts'), TypeError);
  assert.throws(() => identifier('Drafts'), TypeError);
});
