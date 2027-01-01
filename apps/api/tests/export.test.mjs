import assert from 'node:assert/strict';
import test from 'node:test';
import { createMigratedLocalStorage } from './helpers/local-d1-r2.mjs';
import { readBoundedBody } from '../dist/transport/request-body.js';
import { createExportRouter } from '../dist/transport/export/router.js';
import { CORE6_FEATURES, CORE6_MANIFEST, GEKI_FIXTURES, HATTATSU_CONSULTATION, HATTATSU_FIXTURES, SEARCHED_TEXT_FEATURE_IDS } from '@minori/contracts';

const NOW = 1_800_000_000_000;
const ISO_NOW = new Date(NOW).toISOString();
const DAY = 86_400_000;
const ORIGIN = 'http://minori.test';
const draftText = (marker) => JSON.stringify({ subject: `件名 ${marker}`, body: `本文 ${marker}` });

async function fixture(t) {
  const { database: db } = await createMigratedLocalStorage(t, 'export');
  let pendingHook = null;
  const guardedDb = {
    prepare: (query) => db.prepare(query),
    batch: async (statements) => {
      if (pendingHook && --pendingHook.remaining === 0) {
        const { hook } = pendingHook;
        pendingHook = null;
        await hook();
      }
      return db.batch(statements);
    },
  };
  for (const garden of ['garden-a', 'garden-b']) {
    await db.prepare('INSERT INTO organization (id,name,slug,created_at) VALUES (?,?,?,?)').bind(garden, `園 ${garden}`, garden, NOW).run();
    await db.prepare("INSERT INTO organization_states (organization_id,status,version,created_at_ms,updated_at_ms) VALUES (?,'active',1,?,?)").bind(garden, NOW, NOW).run();
  }
  const people = [['author', 'member', 'garden-a'], ['staff', 'member', 'garden-a'], ['admin', 'admin', 'garden-a'], ['owner', 'owner', 'garden-a'], ['other-owner', 'owner', 'garden-b']];
  for (const [id, role, garden] of people) {
    await db.prepare('INSERT INTO user (id,name,email,email_verified,created_at,updated_at) VALUES (?,?,?,1,?,?)').bind(id, `${id} name`, `${id}@example.test`, NOW, NOW).run();
    await db.prepare("INSERT OR IGNORE INTO user_account_states (user_id,status,version,created_at_ms,updated_at_ms) VALUES (?,'active',1,?,?)").bind(id, NOW, NOW).run();
    await db.prepare('INSERT INTO member (id,organization_id,user_id,role,created_at) VALUES (?,?,?,?,?)').bind(`member-${id}`, garden, id, role, NOW).run();
    await db.prepare("INSERT INTO membership_states (member_id,organization_id,user_id,status,version,created_at_ms,updated_at_ms) VALUES (?,?,?,'active',1,?,?)").bind(`member-${id}`, garden, id, NOW, NOW).run();
    await db.prepare('INSERT INTO session (id,expires_at,token,created_at,updated_at,user_id) VALUES (?,?,?,?,?,?)').bind(`session-${id}`, NOW + 60_000, `token-${id}`, NOW, NOW, id).run();
  }
  const run = async (id, userId, marker, featureId = 'mail') => {
    const output = draftText(`結果-${marker}`);
    const saved = SEARCHED_TEXT_FEATURE_IDS.includes(featureId) ? JSON.stringify({ output, sources: [] }) : output;
    await db.prepare("INSERT INTO ai_runs (id,organization_id,user_id,feature_id,operation,idempotency_key,payload_fingerprint,status,settlement_status,result_reference,created_at,updated_at) VALUES (?,'garden-a',?,?,'run',?,'fingerprint','succeeded','settled',?,?,?)").bind(id, userId, featureId, `${id}-key`, `result-${id}`, ISO_NOW, ISO_NOW).run();
    await db.prepare("INSERT INTO ai_run_results (run_id,organization_id,user_id,result_reference,content,retention_expires_at,created_at) VALUES (?,'garden-a',?,?,?,?,?)").bind(id, userId, `result-${id}`, saved, new Date(NOW + DAY).toISOString(), ISO_NOW).run();
    await db.prepare("INSERT INTO drafts (id,run_id,organization_id,user_id,artifact_id,feature_id,revision,last_version,text,retention_expires_at,created_at,updated_at) VALUES (?,?,'garden-a',?,?,?,1,0,?,?,?,?)").bind(`draft-${id}`, id, userId, `result-${id}`, featureId, draftText(`下書き-${marker}`), new Date(NOW + DAY).toISOString(), ISO_NOW, ISO_NOW).run();
  };
  await run('run-author', 'author', 'AUTHOR-PRIVATE');
  await run('run-staff', 'staff', 'STAFF-PRIVATE');
  const share = async (id, userId, visibility, marker, featureId = 'mail') => db.prepare("INSERT INTO shared_artifacts (id,organization_id,author_user_id,author_member_id,feature_id,visibility,status,text,created_at,retention_expires_at) VALUES (?,'garden-a',?,?,?,?,'active',?,?,?)").bind(id, userId, `member-${userId}`, featureId, visibility, draftText(marker), ISO_NOW, new Date(NOW + DAY).toISOString()).run();
  await share('share-org', 'author', 'organization', 'SHARED-ORG');
  await share('share-admins', 'staff', 'administrators', 'SHARED-ADMINS');
  let actor = 'author';
  const router = createExportRouter({ getVerifiedSession: async () => ({ sessionId: `session-${actor}`, userId: actor }), isTrustedOrigin: (r) => r.headers.get('origin') === ORIGIN, readBody: (r) => readBoundedBody(r, 4096), now: () => NOW });
  async function call(path, { method = 'GET', body, key, origin = ORIGIN } = {}) {
    const headers = { origin, 'content-type': 'application/json' };
    if (key) headers['idempotency-key'] = key;
    const response = await router.request(new Request(`${ORIGIN}${path}`, { method, headers, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }), undefined, { DB: guardedDb });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const raw = await response.text();
    const type = response.headers.get('content-type') ?? '';
    return { status: response.status, type, disposition: response.headers.get('content-disposition'), raw, body: type.startsWith('application/json') ? JSON.parse(raw) : raw };
  }
  const create = (scope, format, key, organizationId = 'garden-a') => call('/exports', { method: 'POST', key, body: { organization_id: organizationId, scope, format } });
  const rejoin = async (userId, memberId) => {
    await db.prepare('DELETE FROM membership_states WHERE member_id=?').bind(`member-${userId}`).run();
    await db.prepare('DELETE FROM member WHERE id=?').bind(`member-${userId}`).run();
    await db.prepare("INSERT INTO member (id,organization_id,user_id,role,created_at) VALUES (?,'garden-a',?,'member',?)").bind(memberId, userId, NOW).run();
    await db.prepare("INSERT INTO membership_states (member_id,organization_id,user_id,status,version,created_at_ms,updated_at_ms) VALUES (?,'garden-a',?,'active',1,?,?)").bind(memberId, userId, NOW, NOW).run();
  };
  return { db, call, create, run, share, rejoin, setActor: (id) => { actor = id; }, beforeBatch: (count, hook) => { pendingHook = { remaining: count, hook }; } };
}

test('T-EXPORT-01: 本人の履歴を JSON と Markdown で書き出し、同じキーで二重に作らない', async (t) => {
  const { db, call, create } = await fixture(t);
  const created = await create('own_history', 'json', 'history-json-key-0001');
  assert.equal(created.status, 202, created.raw);
  assert.deepEqual(Object.keys(created.body).sort(), ['expires_at', 'id', 'status']);
  assert.equal(created.body.status, 'completed');
  assert.equal(created.body.expires_at, new Date(NOW + 3_600_000).toISOString());
  assert.deepEqual(await create('own_history', 'json', 'history-json-key-0001'), created);
  assert.equal((await create('own_history', 'markdown', 'history-json-key-0001')).status, 409);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM export_jobs').first()).n, 1);

  const delivered = await call(`/exports/${created.body.id}`);
  assert.equal(delivered.status, 200, delivered.raw);
  assert.match(delivered.disposition, /^attachment; filename="minori-history-\d{8}T\d{6}Z\.json"$/u);
  assert.equal(delivered.body.scope, 'own_history');
  assert.deepEqual(delivered.body.runs.map((item) => [item.id, item.result_text]), [['run-author', draftText('結果-AUTHOR-PRIVATE')]]);
  assert.deepEqual(delivered.body.drafts.map((item) => item.text), [draftText('下書き-AUTHOR-PRIVATE')]);
  assert.deepEqual(delivered.body.shares.map((item) => item.id), ['share-org']);
  assert.ok(!delivered.raw.includes('STAFF-PRIVATE'), '他の職員の結果と下書きは本人の履歴に入らない');
  assert.ok(!delivered.raw.includes('SHARED-ADMINS'), '他人の共有は本人の履歴に入らない');

  const markdown = await create('own_history', 'markdown', 'history-md-key-00001');
  const document = await call(`/exports/${markdown.body.id}`);
  assert.equal(document.status, 200);
  assert.equal(document.type, 'text/markdown; charset=utf-8');
  assert.match(document.disposition, /\.md"$/u);
  assert.match(document.body, /^# minori 書き出し：本人の履歴/u);
  assert.ok(document.body.includes('下書き-AUTHOR-PRIVATE'));
  assert.ok(!document.body.includes('STAFF-PRIVATE'));

  const audits = (await db.prepare("SELECT action, target_type, result FROM audit_logs WHERE action LIKE 'export.%' ORDER BY created_at_ms, action").all()).results;
  assert.deepEqual(audits.map((row) => row.action).sort(), ['export.created', 'export.created', 'export.delivered', 'export.delivered']);
  for (const row of audits) {
    assert.equal(row.target_type, 'export_job');
    assert.deepEqual(Object.keys(JSON.parse(row.result)).sort(), ['format', 'scope', 'status']);
    assert.ok(!row.result.includes('PRIVATE'), '監査に本文を書かない');
  }
  const stored = JSON.stringify((await db.prepare('SELECT * FROM export_jobs').all()).results);
  assert.ok(!stored.includes('PRIVATE'), '書き出しの Job に本文を保存しない');
});

test('T-EXPORT-01: owner の園の管理データに職員の非共有の本文を入れず、owner 以外と他園は 403', async (t) => {
  const { call, create, setActor } = await fixture(t);
  setActor('owner');
  const created = await create('organization_management', 'json', 'org-export-key-00001');
  assert.equal(created.status, 202, created.raw);
  const delivered = await call(`/exports/${created.body.id}`);
  assert.equal(delivered.status, 200, delivered.raw);
  assert.equal(delivered.body.organization.id, 'garden-a');
  assert.equal(delivered.body.retention.conversation_days, 365);
  assert.deepEqual(delivered.body.members.map((item) => item.email).sort(), ['admin@example.test', 'author@example.test', 'owner@example.test', 'staff@example.test']);
  assert.deepEqual(delivered.body.shared_artifacts.map((item) => item.id).sort(), ['share-admins', 'share-org']);
  assert.ok(!delivered.raw.includes('PRIVATE'), 'owner の書き出しに職員個人の非共有の結果・下書きを含めない');
  assert.ok(!delivered.raw.includes('other-owner'), '他園のメンバーを含めない');
  const markdown = await call(`/exports/${(await create('organization_management', 'markdown', 'org-export-key-00002')).body.id}`);
  assert.equal(markdown.status, 200);
  assert.ok(markdown.body.includes('SHARED-ADMINS'));
  assert.ok(!markdown.body.includes('PRIVATE'));

  for (const actor of ['admin', 'author']) {
    setActor(actor);
    const denied = await create('organization_management', 'json', `org-denied-${actor}-0001`);
    assert.equal(denied.status, 403, `${actor} は organization_management を書き出せない`);
    assert.equal(denied.body.code, 'EXPORT_FORBIDDEN');
    assert.equal((await call(`/exports/${created.body.id}`)).status, 404, '他人の Job は見つからない扱い');
  }
  setActor('owner');
  assert.equal((await create('organization_management', 'json', 'org-other-garden-001', 'garden-b')).status, 403, '他園の organization_id では書き出せない');
  assert.equal((await create('own_history', 'json', 'org-other-garden-002', 'garden-b')).status, 403);
  assert.equal((await create('own_history', 'json', 'org-missing-garden-01', 'garden-missing')).status, 403);
});

test('T-EXPORT-01: 配信のたびに検査し直し、退園・役割変更・解除・保持期限切れ・Job の期限切れを渡さない', async (t) => {
  const { db, call, create, rejoin, setActor } = await fixture(t);
  const history = await create('own_history', 'json', 'revalidate-key-00001');
  await db.prepare("UPDATE shared_artifacts SET status='revoked', revoked_at=?, delete_after=? WHERE id='share-org'").bind(ISO_NOW, new Date(NOW + 30 * DAY).toISOString()).run();
  await db.prepare("UPDATE drafts SET created_at=?, retention_expires_at=? WHERE id='draft-run-author'").bind(new Date(NOW - 2 * DAY).toISOString(), new Date(NOW - 1).toISOString()).run();
  await db.prepare("UPDATE ai_run_results SET created_at=?, retention_expires_at=? WHERE run_id='run-author'").bind(new Date(NOW - 2 * DAY).toISOString(), new Date(NOW - 1).toISOString()).run();
  const after = await call(`/exports/${history.body.id}`);
  assert.equal(after.status, 200, after.raw);
  assert.deepEqual(after.body.runs, [], '保持期限切れの結果しかない実行は含めない');
  assert.deepEqual(after.body.drafts, [], '保持期限切れの下書きは含めない');
  assert.deepEqual(after.body.shares, [], '受付後に解除した共有は含めない');

  await db.prepare("UPDATE membership_states SET status='suspended', version=version+1 WHERE member_id='member-author'").run();
  assert.equal((await call(`/exports/${history.body.id}`)).status, 403, '受付後に所属が止まったら渡さない');
  await rejoin('author', 'member-author-2');
  assert.equal((await call(`/exports/${history.body.id}`)).status, 403, '退園して再入園しても退園前の Job は渡さない');

  setActor('owner');
  const management = await create('organization_management', 'json', 'revalidate-key-00002');
  const changeRole = (role) => db.batch([
    db.prepare('UPDATE member SET role=? WHERE id=?').bind(role, 'member-owner'),
    db.prepare("UPDATE membership_states SET version=version+1 WHERE member_id='member-owner'"),
  ]);
  await changeRole('admin');
  assert.equal((await call(`/exports/${management.body.id}`)).status, 403, '受付後に owner でなくなったら渡さない');
  await changeRole('owner');
  const restored = await call(`/exports/${management.body.id}`);
  assert.equal(restored.status, 403, '降格のあと owner に戻っても、受付時の Job は渡さない');
  assert.equal(restored.body.code, 'EXPORT_MEMBERSHIP_CHANGED');
  const reissued = await create('organization_management', 'json', 'revalidate-key-00003');
  assert.equal((await call(`/exports/${reissued.body.id}`)).status, 200, '役割を戻した後に作り直せば書き出せる');
  await db.prepare('UPDATE export_jobs SET created_at=?, expires_at=? WHERE id=?').bind(new Date(NOW - 2 * 3_600_000).toISOString(), new Date(NOW - 1).toISOString(), management.body.id).run();
  assert.equal((await call(`/exports/${management.body.id}`)).status, 404, '期限後の Job は渡さない');
  const renewed = await create('organization_management', 'json', 'revalidate-key-00002');
  assert.equal(renewed.status, 202, '期限切れの Job のキーは新しい書き出しに使える');
  assert.notEqual(renewed.body.id, management.body.id);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM export_jobs WHERE id=?').bind(management.body.id).first()).n, 0, '期限切れの Job は片付ける');
});

test('T-EXPORT-01: 入力・送信元・ログインの不備を拒否する', async (t) => {
  const { db, call, create } = await fixture(t);
  assert.equal((await call('/exports', { method: 'POST', body: { organization_id: 'garden-a', scope: 'own_history', format: 'json' } })).status, 400, 'Idempotency-Key は必須');
  assert.equal((await call('/exports', { method: 'POST', key: 'invalid-input-key-001', body: { organization_id: 'garden-a', scope: 'everything', format: 'json' } })).status, 400);
  assert.equal((await call('/exports', { method: 'POST', key: 'invalid-input-key-002', body: { organization_id: 'garden-a', scope: 'own_history', format: 'csv' } })).status, 400);
  assert.equal((await call('/exports', { method: 'POST', key: 'invalid-input-key-003', body: { organization_id: 'garden-a', scope: 'own_history', format: 'json', extra: true } })).status, 400);
  assert.equal((await call('/exports', { method: 'POST', key: 'invalid-input-key-004', origin: 'http://other.test', body: { organization_id: 'garden-a', scope: 'own_history', format: 'json' } })).status, 403);
  assert.equal((await call('/exports/missing-export')).status, 404);
  const created = await create('own_history', 'json', 'session-expiry-key-01');
  await db.prepare("UPDATE session SET expires_at=? WHERE id='session-author'").bind(NOW).run();
  assert.equal((await call(`/exports/${created.body.id}`)).status, 401);
});

test('T-EXPORT-01: 同じキーの同時の作成は1件にまとめ、別の園に使い回すと 409', async (t) => {
  const { db, create } = await fixture(t);
  const concurrent = await Promise.all([1, 2, 3].map(() => create('own_history', 'json', 'concurrent-export-0001')));
  assert.deepEqual(concurrent.map((item) => item.status), [202, 202, 202]);
  assert.equal(new Set(concurrent.map((item) => item.body.id)).size, 1);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM export_jobs').first()).n, 1);
  await db.prepare("INSERT INTO member (id,organization_id,user_id,role,created_at) VALUES ('member-author-b','garden-b','author','member',?)").bind(NOW).run();
  await db.prepare("INSERT INTO membership_states (member_id,organization_id,user_id,status,version,created_at_ms,updated_at_ms) VALUES ('member-author-b','garden-b','author','active',1,?,?)").bind(NOW, NOW).run();
  const otherGarden = await create('own_history', 'json', 'concurrent-export-0001', 'garden-b');
  assert.equal(otherGarden.status, 409);
  assert.equal(otherGarden.body.code, 'IDEMPOTENCY_PAYLOAD_CONFLICT');
});

test('T-EXPORT-01: Markdown は項目の見出しを付け、本文の記号で枠を壊さない', async (t) => {
  const { db, call, create } = await fixture(t);
  const tricky = JSON.stringify({ subject: '件名 <b>#見出し</b>', body: '前\n````\n# 偽の見出し\n````\n後' });
  await db.prepare("UPDATE drafts SET text=? WHERE id='draft-run-author'").bind(tricky).run();
  const document = (await call(`/exports/${(await create('own_history', 'markdown', 'markdown-escape-0001')).body.id}`)).body;
  assert.ok(document.includes('#### 件名'));
  assert.ok(document.includes('#### 本文'));
  assert.ok(document.includes('`````text\n前\n````\n# 偽の見出し\n````\n後\n`````'), '本文のバッククォートより長い枠で囲む');
  assert.ok(!document.includes('\n### 偽の見出し'));
});

test('T-EXPORT-01: 劇脚本の実行は Markdown で題名・配役・台本の見出しに分けて書き、JSON の原文を出さない', async (t) => {
  const { db, call, create } = await fixture(t);
  const [{ draft }] = GEKI_FIXTURES;
  await db.prepare("INSERT INTO ai_runs (id,organization_id,user_id,feature_id,operation,idempotency_key,payload_fingerprint,status,settlement_status,result_reference,created_at,updated_at) VALUES ('run-geki','garden-a','author','geki','run','run-geki-key','fingerprint','succeeded','settled','result-run-geki',?,?)").bind(ISO_NOW, ISO_NOW).run();
  await db.prepare("INSERT INTO ai_run_results (run_id,organization_id,user_id,result_reference,content,retention_expires_at,created_at) VALUES ('run-geki','garden-a','author','result-run-geki',?,?,?)").bind(JSON.stringify(draft), new Date(NOW + DAY).toISOString(), ISO_NOW).run();
  const document = (await call(`/exports/${(await create('own_history', 'markdown', 'markdown-geki-key001')).body.id}`)).body;
  for (const label of ['#### 題名', '#### あらすじ', '#### 配役一覧', '#### 台本', '#### 演出・準備のメモ']) assert.ok(document.includes(label), label);
  assert.ok(document.includes(draft.title));
  assert.ok(document.includes('【場面1】'));
  assert.ok(!document.includes('"staging_notes"'));
});

test('T-EXPORT-01: 園の管理データに招待と保持期間を入れ、短縮の発効後の共有は入れない', async (t) => {
  const { db, call, create, setActor } = await fixture(t);
  await db.prepare("INSERT INTO tenant_invitations (id,organization_id,recipient_email,role,status,token_hash,token_version,expires_at_ms,created_at_ms,updated_at_ms,inviter_id) VALUES ('invite-1','garden-a','new@example.test','member','pending',?,1,?,?,?,'owner')").bind('a'.repeat(64), NOW + DAY, NOW - 1, NOW - 1).run();
  await db.prepare("INSERT INTO tenant_invitations (id,organization_id,recipient_email,role,status,token_hash,token_version,expires_at_ms,created_at_ms,updated_at_ms,inviter_id) VALUES ('invite-2','garden-a','old@example.test','member','pending',?,1,?,?,?,'owner')").bind('b'.repeat(64), NOW - 1, NOW - DAY, NOW - DAY).run();
  await db.prepare("INSERT INTO organization_retention_policies (organization_id,conversation_days,pending_days,pending_effective_at,pending_requested_at,pending_requested_by_user_id,version,updated_at) VALUES ('garden-a',365,30,?,?,'owner',2,?)").bind(new Date(NOW - 1).toISOString(), new Date(NOW - 8 * DAY).toISOString(), new Date(NOW - 8 * DAY).toISOString()).run();
  await db.prepare("UPDATE shared_artifacts SET created_at=? WHERE id='share-admins'").bind(new Date(NOW - 40 * DAY).toISOString()).run();
  setActor('owner');
  const delivered = await call(`/exports/${(await create('organization_management', 'json', 'org-policy-key-00001')).body.id}`);
  assert.equal(delivered.status, 200, delivered.raw);
  assert.deepEqual(delivered.body.invitations, [{ email: 'new@example.test', role: 'member', expires_at: new Date(NOW + DAY).toISOString() }]);
  assert.deepEqual(delivered.body.retention, { conversation_days: 30 }, '発効した短縮を保持期間として出す');
  assert.deepEqual(delivered.body.shared_artifacts.map((item) => item.id), ['share-org'], '短縮の発効で期限を過ぎた共有は入れない');
  assert.equal(delivered.body.members[0].role, 'owner', 'owner を先頭に並べる');
});

test('T-EXPORT-01: 上限を超える書き出しは本文を読まずに 409 にし、配信の監査を残さない', async (t) => {
  const { db, call, create } = await fixture(t);
  const big = JSON.stringify({ subject: 's', body: 'あ'.repeat(87_000) });
  for (let index = 0; index < 33; index++) {
    const id = `run-big-${index}`;
    await db.prepare("INSERT INTO ai_runs (id,organization_id,user_id,feature_id,operation,idempotency_key,payload_fingerprint,status,settlement_status,result_reference,created_at,updated_at) VALUES (?,'garden-a','author','mail','run',?,'fingerprint','succeeded','settled',?,?,?)").bind(id, `${id}-key`, `result-${id}`, ISO_NOW, ISO_NOW).run();
    await db.prepare("INSERT INTO drafts (id,run_id,organization_id,user_id,artifact_id,feature_id,revision,last_version,text,retention_expires_at,created_at,updated_at) VALUES (?,?,'garden-a','author',?,'mail',1,0,?,?,?,?)").bind(`draft-${id}`, id, `result-${id}`, big, new Date(NOW + DAY).toISOString(), ISO_NOW, ISO_NOW).run();
  }
  const created = await create('own_history', 'json', 'too-large-export-001');
  const rejected = await call(`/exports/${created.body.id}`);
  assert.equal(rejected.status, 409);
  assert.equal(rejected.body.code, 'EXPORT_TOO_LARGE');
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action='export.delivered'").first()).n, 0);
});

test('T-EXPORT-01: 退園したメンバーの共有は「退園したメンバー」として名前を出さずに入れ、再入園後の本人の履歴に退園前の共有は入れない', async (t) => {
  const { call, create, share, rejoin, setActor } = await fixture(t);
  await share('share-before-leave', 'staff', 'organization', 'SHARED-BEFORE-LEAVE');
  await rejoin('staff', 'member-staff-2');
  setActor('owner');
  const delivered = await call(`/exports/${(await create('organization_management', 'json', 'left-author-key-0001')).body.id}`);
  assert.equal(delivered.status, 200, delivered.raw);
  const byId = Object.fromEntries(delivered.body.shared_artifacts.map((item) => [item.id, item.author]));
  assert.deepEqual(byId['share-before-leave'], { kind: 'left', name: null });
  assert.deepEqual(byId['share-org'], { kind: 'active', name: 'author name' });
  const markdown = (await call(`/exports/${(await create('organization_management', 'markdown', 'left-author-key-0002')).body.id}`)).body;
  assert.ok(markdown.includes('- 作成者: 退園したメンバー'));
  assert.ok(markdown.includes('SHARED-BEFORE-LEAVE'));

  setActor('staff');
  const history = await call(`/exports/${(await create('own_history', 'json', 'left-author-key-0003')).body.id}`);
  assert.equal(history.status, 200, history.raw);
  assert.deepEqual(history.body.runs.map((item) => item.id), ['run-staff'], '保持期限内の退園前の実行は本人の履歴に戻る');
  assert.deepEqual(history.body.drafts.map((item) => item.id), ['draft-run-staff'], '保持期限内の退園前の下書きは本人の履歴に戻る');
  assert.deepEqual(history.body.shares, [], '退園前に作った共有の管理権は戻さないので、本人の履歴には入れない');
});

test('T-EXPORT-01: 画像の実行は画像IDだけを入れ、未精算・失敗・ファイル未完了の実行は入れない', async (t) => {
  const { db, call, create } = await fixture(t);
  const insertRun = (id, status, settlement) => db.prepare("INSERT INTO ai_runs (id,organization_id,user_id,feature_id,operation,idempotency_key,payload_fingerprint,status,settlement_status,result_reference,created_at,updated_at) VALUES (?,'garden-a','author','nurie','run',?,'fingerprint',?,?,?,?,?)").bind(id, `${id}-key`, status, settlement, `artifact-${id}`, ISO_NOW, ISO_NOW).run();
  const insertImage = async (id, fileStatus) => {
    const verified = fileStatus === 'ready' ? ['v1', 'etag', 10, 'c'.repeat(64)] : [null, null, null, null];
    await db.prepare("INSERT INTO private_files (id,object_key,organization_id,owner_user_id,status,extension,content_type,max_bytes,upload_expires_at_ms,retention_expires_at_ms,object_version,object_etag,size_bytes,sha256,revision,created_at_ms,updated_at_ms) VALUES (?,?,'garden-a','author',?,'png','image/png',1024,?,?,?,?,?,?,1,?,?)").bind(`file-${id}`, `objects/${id}`, fileStatus, NOW + DAY, NOW + DAY, ...verified, NOW, NOW).run();
    await db.prepare("INSERT INTO artifacts (id,run_id,organization_id,user_id,kind,file_id,content_type,width,height,byte_length,retention_expires_at,created_at) VALUES (?,?,'garden-a','author','image',?,'image/png',1024,1024,10,?,?)").bind(`artifact-${id}`, id, `file-${id}`, new Date(NOW + DAY).toISOString(), ISO_NOW).run();
  };
  await insertRun('run-image', 'succeeded', 'settled');
  await insertImage('run-image', 'ready');
  await insertRun('run-image-pending', 'succeeded', 'settled');
  await insertImage('run-image-pending', 'pending');
  await insertRun('run-image-failed', 'failed', 'settled');
  await insertRun('run-image-unsettled', 'succeeded', 'not_started');
  await insertImage('run-image-unsettled', 'ready');
  await insertImage('run-image-failed', 'ready');
  const delivered = await call(`/exports/${(await create('own_history', 'json', 'image-run-key-000001')).body.id}`);
  assert.equal(delivered.status, 200, delivered.raw);
  const image = delivered.body.runs.find((item) => item.id === 'run-image');
  assert.deepEqual(image, { id: 'run-image', feature_id: 'nurie', created_at: ISO_NOW, result_text: null, image_artifact_id: 'artifact-run-image' });
  assert.deepEqual(delivered.body.runs.map((item) => item.id).sort(), ['run-author', 'run-image']);
});

test('T-EXPORT-01: 文章の App はどれも、結果・下書き・共有を App の名前で書き出し、まだ読み方のない App の本文も落とさない', async (t) => {
  const { call, create, run, share, setActor } = await fixture(t);
  const written = CORE6_MANIFEST.filter(({ uiType, imageOutput }) => uiType === 'form' && imageOutput === undefined).map(({ featureId }) => featureId);
  const apps = CORE6_FEATURES.filter(({ id }) => written.includes(id));
  for (const { id } of apps) {
    await run(`run-${id}`, 'author', `実行-${id}`, id);
    await share(`share-${id}`, 'author', 'organization', `共有-${id}`, id);
  }
  const ids = [...apps.map(({ id }) => id), 'mail'].sort();
  const json = await call(`/exports/${(await create('own_history', 'json', 'every-json-key-00001')).body.id}`);
  assert.equal(json.status, 200, json.raw);
  for (const section of ['runs', 'drafts', 'shares']) assert.deepEqual(json.body[section].map((item) => item.feature_id).sort(), ids, section);
  const markdown = await call(`/exports/${(await create('own_history', 'markdown', 'every-md-key-0000001')).body.id}`);
  assert.equal(markdown.status, 200, markdown.raw);
  for (const { id, name } of apps) {
    assert.ok(markdown.body.split(`### ${name}・`).length > 3, `${name} は実行・下書き・共有の3か所に出る`);
    for (const marker of [`結果-実行-${id}`, `下書き-実行-${id}`, `共有-${id}`]) assert.ok(markdown.body.includes(marker), marker);
  }
  setActor('owner');
  const garden = await call(`/exports/${(await create('organization_management', 'json', 'every-org-key-000001')).body.id}`);
  assert.equal(garden.status, 200, garden.raw);
  assert.deepEqual(garden.body.shared_artifacts.map((item) => item.feature_id).sort(), [...ids, 'mail'].sort());
});

test('T-EXPORT-01: 発達特性サポートの結果・下書き・共有には、JSON でも Markdown でも決まった相談先の案内を付け、ほかの App には付けない', async (t) => {
  const { db, call, create, run, share, setActor } = await fixture(t);
  await run('run-hattatsu', 'author', '実行', 'hattatsu');
  await share('share-hattatsu', 'author', 'administrators', '共有', 'hattatsu');
  const plan = JSON.stringify(HATTATSU_FIXTURES[0].draft);
  await db.prepare("UPDATE ai_run_results SET content=? WHERE run_id='run-hattatsu'").bind(plan).run();
  await db.prepare("UPDATE drafts SET text=? WHERE run_id='run-hattatsu'").bind(plan).run();
  await db.prepare("UPDATE shared_artifacts SET text=? WHERE id='share-hattatsu'").bind(plan).run();
  const fixed = (items) => Object.fromEntries(items.map((item) => [item.feature_id, item.fixed_section]));
  const json = await call(`/exports/${(await create('own_history', 'json', 'hattatsu-json-key-01')).body.id}`);
  for (const section of ['runs', 'drafts', 'shares']) assert.deepEqual(fixed(json.body[section]), { mail: undefined, hattatsu: HATTATSU_CONSULTATION }, section);
  const markdown = await call(`/exports/${(await create('own_history', 'markdown', 'hattatsu-md-key-0001')).body.id}`);
  assert.equal(markdown.body.split(HATTATSU_CONSULTATION.value).length - 1, 3);
  setActor('owner');
  const garden = await call(`/exports/${(await create('organization_management', 'json', 'hattatsu-org-key-001')).body.id}`);
  assert.deepEqual(fixed(garden.body.shared_artifacts), { mail: undefined, hattatsu: HATTATSU_CONSULTATION });
  setActor('author');
  await db.prepare("UPDATE shared_artifacts SET text='読めない本文' WHERE id='share-hattatsu'").run();
  await db.prepare("DELETE FROM ai_run_results WHERE run_id='run-hattatsu'").run();
  const unreadable = await call(`/exports/${(await create('own_history', 'markdown', 'hattatsu-md-key-0002')).body.id}`);
  assert.match(unreadable.body, /読めない本文/u);
  assert.equal(unreadable.body.split(HATTATSU_CONSULTATION.value).length - 1, 2, '下書きと、読めない共有に1つずつ');
  const withoutResult = await call(`/exports/${(await create('own_history', 'json', 'hattatsu-json-key-02')).body.id}`);
  assert.deepEqual(withoutResult.body.runs.map((run) => run.feature_id), ['mail'], '結果のない実行は書き出さないので、案内だけが残ることはない');
});

test('T-EXPORT-01: 行数の上限を超える書き出しも 409 にする', async (t) => {
  const { db, call, create } = await fixture(t);
  const statements = [];
  for (let index = 0; index < 1000; index++) {
    const id = `run-many-${index}`;
    statements.push(db.prepare("INSERT INTO ai_runs (id,organization_id,user_id,feature_id,operation,idempotency_key,payload_fingerprint,status,settlement_status,result_reference,created_at,updated_at) VALUES (?,'garden-a','author','mail','run',?,'fingerprint','succeeded','settled',?,?,?)").bind(id, `${id}-key`, `result-${id}`, ISO_NOW, ISO_NOW));
    statements.push(db.prepare("INSERT INTO drafts (id,run_id,organization_id,user_id,artifact_id,feature_id,revision,last_version,text,retention_expires_at,created_at,updated_at) VALUES (?,?,'garden-a','author',?,'mail',1,0,?,?,?,?)").bind(`draft-${id}`, id, `result-${id}`, draftText(index), new Date(NOW + DAY).toISOString(), ISO_NOW, ISO_NOW));
  }
  for (let offset = 0; offset < statements.length; offset += 100) await db.batch(statements.slice(offset, offset + 100));
  const rejected = await call(`/exports/${(await create('own_history', 'json', 'too-many-rows-key-01')).body.id}`);
  assert.equal(rejected.status, 409);
  assert.equal(rejected.body.code, 'EXPORT_TOO_LARGE');
});

test('T-EXPORT-01: 有効な Job が上限に達したら 429 にし、Job も監査も増やさない', async (t) => {
  const { db, create } = await fixture(t);
  for (let index = 0; index < 20; index++) {
    assert.equal((await create('own_history', 'json', `quota-key-${String(index).padStart(8, '0')}`)).status, 202);
  }
  const rejected = await create('own_history', 'json', 'quota-key-overflow01');
  assert.equal(rejected.status, 429);
  assert.equal(rejected.body.code, 'EXPORT_QUOTA_EXCEEDED');
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM export_jobs').first()).n, 20);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action='export.created'").first()).n, 20);
  assert.equal((await create('own_history', 'json', 'quota-key-00000000')).status, 202, '同じキーの再送は上限に数えない');
});

test('T-EXPORT-01: 受付と本文の読み出しの間に owner でなくなったら、同じ batch の検査で止める', async (t) => {
  const { db, call, create, setActor, beforeBatch } = await fixture(t);
  const demote = () => db.prepare("UPDATE member SET role='admin' WHERE id='member-owner'").run();
  setActor('owner');
  beforeBatch(2, demote);
  const raced = await create('organization_management', 'json', 'role-race-key-000001');
  assert.equal(raced.status, 409);
  assert.equal(raced.body.code, 'AUTHORIZATION_CHANGED');
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM export_jobs').first()).n, 0, 'Job を書き込む batch の役割ガードで止まる');
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action LIKE 'export.%'").first()).n, 0);
  await db.prepare("UPDATE member SET role='owner' WHERE id='member-owner'").run();
  const created = await create('organization_management', 'json', 'role-race-key-000002');
  beforeBatch(1, demote);
  const delivered = await call(`/exports/${created.body.id}`);
  assert.equal(delivered.status, 409);
  assert.equal((await db.prepare("SELECT COUNT(*) AS n FROM audit_logs WHERE action='export.delivered'").first()).n, 0);
});

test('T-EXPORT-01: 上限の直前に同じキーが同時に届いても、後の要求は前の Job を受け取る', async (t) => {
  const { create, beforeBatch } = await fixture(t);
  for (let index = 0; index < 19; index++) {
    assert.equal((await create('own_history', 'json', `quota-race-${String(index).padStart(8, '0')}`)).status, 202);
  }
  let first;
  beforeBatch(2, async () => { first = await create('own_history', 'json', 'quota-race-shared-key'); });
  const second = await create('own_history', 'json', 'quota-race-shared-key');
  assert.equal(first.status, 202);
  assert.equal(second.status, 202, second.raw);
  assert.equal(second.body.id, first.body.id);
});

test('T-EXPORT-01: Markdown は日本語の名前と日本時間で書き、名前の記号やURLを書式にしない', async (t) => {
  const { db, call, create, setActor } = await fixture(t);
  await db.prepare("UPDATE user SET name=? WHERE id='staff'").bind('*太字* [リンク](https://evil.test) <img> & #見出し\n改行 www.evil.test').run();
  setActor('owner');
  const markdown = (await call(`/exports/${(await create('organization_management', 'markdown', 'markdown-label-key01')).body.id}`)).body;
  assert.ok(markdown.includes('- 作成日時: 2027-01-15 17:00\n- 時刻はすべて日本時間です。'), markdown);
  assert.ok(markdown.includes('\\*太字\\* \\[リンク\\]\\(https:\\/\\/evil.test\\) \\<img\\> \\& \\#見出し 改行 www\\.evil.test（メール: staff\\@example.test）・職員・在籍中'), markdown);
  assert.ok(markdown.includes('### メール返信・2027-01-15 17:00'));
  assert.ok(markdown.includes('- 公開範囲: 園長（管理者）と副管理者'));
  assert.ok(markdown.includes('- 公開範囲: 園の全員'));
  assert.ok(!markdown.includes('administrators') && !markdown.includes('(UTC)'));
});
