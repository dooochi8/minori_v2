import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { Miniflare } from 'miniflare';
import { readBoundedBody } from '../dist/transport/request-body.js';
import { createRetentionRouter } from '../dist/transport/retention/router.js';
import { currentConversationRetentionDays } from '../dist/domain/retention/conversation-retention.js';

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
    { affected_count: 0, immediate_count: 0, effective_at: iso(START + 7 * DAY) });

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
  assert.equal(await currentConversationRetentionDays(f.db, 'garden-a', f.now()), 30, '再適用しても同じ状態');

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
