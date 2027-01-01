import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';
import { Miniflare } from 'miniflare';
import { GEKI_FIXTURES, HATTATSU_FIXTURES, TEXT_FIELD_FEATURE_IDS, TEXT_FIELDS } from '@minori/contracts';
import { readBoundedBody } from '../dist/transport/request-body.js';
import { purgeExpiredBodies } from '../dist/domain/retention/expired-bodies.js';
import { createTextDocumentsRouter } from '../dist/transport/content/router.js';

const NOW = 1_800_000_000_000;
const ORIGIN = 'http://minori.test';
const text = (n) => JSON.stringify({subject:` 件名 ${n} `,body:`本文\n ${n} `});

async function fixture(t) {
  const name = `content-${crypto.randomUUID()}`;
  const runtime = new Miniflare({workers:[{config:{name,type:'worker',compatibilityDate:'2026-09-22',manifest:{mainModule:'index.js',modulesRoot:process.cwd(),modules:{'index.js':{type:'esm',contents:"export default {fetch(){return new Response('ok')}}"}}},env:{DB:{type:'d1',name}}}}]});
  t.after(()=>runtime.dispose());
  const db = await runtime.getD1Database('DB');
  const directory = new URL('../../../packages/db/drizzle/',import.meta.url);
  for (const name of (await readdir(directory)).filter(n=>n.endsWith('.sql')).sort()) {
    const sql=await readFile(new URL(name,directory),'utf8');
    for(const statement of sql.split('--> statement-breakpoint'))if(statement.trim())await db.prepare(statement).run();
  }
  await db.prepare("INSERT INTO organization (id,name,slug,created_at) VALUES ('garden-a','園','garden-a',?)").bind(NOW).run();
  await db.prepare("INSERT INTO organization_states (organization_id,status,version,created_at_ms,updated_at_ms) VALUES ('garden-a','active',1,?,?)").bind(NOW,NOW).run();
  for (const [id,role] of [['author','member'],['viewer','member'],['manager','owner']]) {
    await db.prepare('INSERT INTO user (id,name,email,email_verified,created_at,updated_at) VALUES (?,?,?,1,?,?)').bind(id,id,`${id}@example.test`,NOW,NOW).run();
    await db.prepare("INSERT OR IGNORE INTO user_account_states (user_id,status,version,created_at_ms,updated_at_ms) VALUES (?,'active',1,?,?)").bind(id,NOW,NOW).run();
    await db.prepare('INSERT INTO member (id,organization_id,user_id,role,created_at) VALUES (?,\'garden-a\',?,?,?)').bind(`member-${id}`,id,role,NOW).run();
    await db.prepare("INSERT INTO membership_states (member_id,organization_id,user_id,status,version,created_at_ms,updated_at_ms) VALUES (?,'garden-a',?,'active',1,?,?)").bind(`member-${id}`,id,NOW,NOW).run();
    await db.prepare('INSERT INTO session (id,expires_at,token,created_at,updated_at,user_id) VALUES (?,?,?,?,?,?)').bind(`session-${id}`,NOW+60000,`token-${id}`,NOW,NOW,id).run();
  }
  await db.prepare("INSERT INTO ai_runs (id,organization_id,user_id,feature_id,operation,idempotency_key,payload_fingerprint,status,settlement_status,result_reference,created_at,updated_at) VALUES ('run-a','garden-a','author','mail','run','run-key','fingerprint','succeeded','settled','result-a',?,?)").bind(new Date(NOW).toISOString(),new Date(NOW).toISOString()).run();
  await db.prepare("INSERT INTO ai_run_results (run_id,organization_id,user_id,result_reference,content,retention_expires_at,created_at) VALUES ('run-a','garden-a','author','result-a',?,?,?)").bind(text(0),new Date(NOW+86400000).toISOString(),new Date(NOW).toISOString()).run();
  let actor='author';
  let clock=NOW;
  let interceptAt=0;
  let batchCount=0;
  let interceptSql='';
  const database={prepare:(sql)=>db.prepare(sql),async batch(statements){batchCount++;if(batchCount===interceptAt)await db.prepare(interceptSql).run();return db.batch(statements);}};
  const router=createTextDocumentsRouter({getVerifiedSession:async()=>({sessionId:`session-${actor}`,userId:actor}),isTrustedOrigin:r=>r.headers.get('origin')===ORIGIN,readBody:r=>readBoundedBody(r,65536),now:()=>clock});
  async function call(path,{method='GET',body,emptyBody=false,key,origin=ORIGIN,organizationId='garden-a'}={}){
    const headers={origin,'content-type':'application/json','x-minori-organization-id':organizationId};if(key)headers['idempotency-key']=key;
    const response=await router.request(new Request(`${ORIGIN}${path}`,{method,headers,...(emptyBody?{body:''}:body===undefined?{}:{body:JSON.stringify(body)})}),undefined,{DB:database});
    assert.equal(response.headers.get('cache-control'),'no-store');
    return {status:response.status,body:await response.json()};
  }
  return {db,call,setActor:id=>{actor=id},setNow:at=>{clock=at},interceptNextMutation:(sql="UPDATE membership_states SET version=version+1 WHERE member_id='member-author'")=>{interceptSql=sql;interceptAt=batchCount+2}};
}

test('D1: 下書きCAS・明示20版・復元・snapshot・所属epoch・管理解除を通す',async(t)=>{
  const f=await fixture(t);const {db,call}=f;
  assert.equal((await call('/artifacts/result-a/drafts',{method:'POST'})).status,400);
  assert.equal((await call('/artifacts/result-a/drafts',{method:'POST',key:'create-draft-key-0001',origin:'http://other.test'})).status,403);
  const created=await call('/artifacts/result-a/drafts',{method:'POST',key:'create-draft-key-0001'});
  assert.equal(created.status,201);const draft=created.body;const path=`/drafts/${draft.id}`;
  assert.deepEqual(await call('/artifacts/result-a/drafts',{method:'POST',key:'create-draft-key-0001'}),created);
  assert.equal(draft.text,text(0));
  f.setActor('viewer');assert.equal((await call(path)).status,404);f.setActor('author');
  const saved=await call(path,{method:'PUT',key:'auto-save-draft-0001',body:{expected_revision:1,text:text(1)}});
  assert.equal(saved.status,200);assert.equal(saved.body.revision,2);
  assert.deepEqual(await call(path,{method:'PUT',key:'auto-save-draft-0001',body:{expected_revision:1,text:text(1)}}),saved);
  assert.equal((await call(path,{method:'PUT',key:'auto-save-draft-0001',body:{expected_revision:1,text:text(2)}})).status,409);
  assert.equal((await call(`${path}/versions`)).body.items.length,0);
  assert.equal((await call(path,{method:'PUT',key:'bad-output-draft-001',body:{expected_revision:2,text:'{}'}})).status,400);
  let revision=2;
  for(let n=1;n<=22;n++){
    const saved=await call(path,{method:'PUT',key:`explicit-save-key-${String(n).padStart(4,'0')}`,body:{expected_revision:revision,text:text(n),create_version:true}});
    assert.equal(saved.status,200,JSON.stringify(saved));revision=saved.body.revision;
  }
  const versions=(await call(`${path}/versions`)).body.items;
  assert.equal(versions.length,20);assert.equal(versions[0].version,22);assert.equal(versions.at(-1).version,3);
  assert.equal((await call(`${path}/versions/3/restore`,{method:'POST',key:'restore-draft-key-0001',body:{}})).status,400);
  const restored=await call(`${path}/versions/3/restore`,{method:'POST',key:'restore-draft-key-0002',body:{expected_revision:revision}});
  assert.equal(restored.status,200);revision=restored.body.revision;assert.equal(restored.body.text,text(3));
  assert.equal((await call(`${path}/versions`)).body.items.length,20);
  assert.deepEqual(await call(path,{method:'PUT',key:'auto-save-draft-0001',body:{expected_revision:1,text:text(1)}}),saved,'古い自動保存も再送bodyから同じ応答を再構成する');
  const stale=await call(path,{method:'PUT',key:'stale-draft-key-0001',body:{expected_revision:1,text:text(99)}});assert.equal(stale.status,409);
  const concurrent=await Promise.all([1,2].map(n=>call(path,{method:'PUT',key:`concurrent-save-key-${n}`,body:{expected_revision:revision,text:text(n+30)}})));
  assert.deepEqual(concurrent.map(r=>r.status).sort(),[200,409]);revision++;
  const current=(await call(path)).body;
  const shared=await call('/artifacts/result-a/shares',{method:'POST',key:'share-draft-key-0001',body:{visibility:'organization',draft_revision:revision,draft_id:draft.id}});
  assert.equal(shared.status,201,JSON.stringify(shared));assert.equal(shared.body.content,current.text);
  const sharePath=`/shared-artifacts/${shared.body.id}`;
  assert.equal(shared.body.feature_id,'mail');assert.equal(shared.body.viewer_is_author,true);
  assert.ok(!('run_id' in shared.body));assert.ok(!('draft_id' in shared.body));assert.ok(!('artifact_id' in shared.body));
  const changed=await call(path,{method:'PUT',key:'after-share-save-001',body:{expected_revision:revision,text:text(90)}});assert.equal(changed.status,200);revision++;
  assert.equal((await call(sharePath)).body.content,current.text);
  assert.equal((await call(`${path}/versions`)).body.items.length,20);
  const restricted=await call('/artifacts/result-a/shares',{method:'POST',key:'share-draft-key-0002',body:{visibility:'administrators',draft_revision:revision}});assert.equal(restricted.status,201);
  const restrictedPath=`/shared-artifacts/${restricted.body.id}`;
  const explicit23=await call(path,{method:'PUT',key:'explicit-save-key-0023',body:{expected_revision:revision,text:text(23),create_version:true}});
  assert.equal(explicit23.status,200);revision++;
  assert.equal((await call(`${path}/versions/3/restore`,{method:'POST',key:'restore-draft-key-0002',body:{expected_revision:restored.body.revision-1}})).status,409,'20版から消えた参照のreceiptは本文を複製せず閉じる');
  const receipts=await db.prepare('SELECT response_json, retention_expires_at FROM content_idempotency_records').all();
  assert.ok(receipts.results.every(r=>!('text' in JSON.parse(r.response_json))&&!('content' in JSON.parse(r.response_json))&&r.retention_expires_at>new Date(NOW).toISOString()));
  f.setActor('viewer');assert.equal((await call(sharePath)).status,200);assert.equal((await call(restrictedPath)).status,404);
  const viewerList=(await call('/organizations/garden-a/shared-artifacts')).body;
  assert.equal(viewerList.items.length,1);assert.equal(viewerList.items[0].feature_id,'mail');assert.equal(viewerList.items[0].viewer_is_author,false,'他人の共有は作成者として扱わない');
  f.setActor('manager');assert.equal((await call(restrictedPath)).status,200);assert.equal((await call(restrictedPath)).body.viewer_is_author,false);
  f.setActor('author');assert.deepEqual((await call('/organizations/garden-a/shared-artifacts')).body.items.map(item=>item.viewer_is_author),[true,true]);
  f.interceptNextMutation();
  assert.equal((await call(path,{method:'PUT',key:'race-authorization-001',body:{expected_revision:revision,text:text(100)}})).status,409);
  assert.equal((await call(path)).body.revision,revision);
  assert.equal((await db.prepare("SELECT content FROM ai_run_results WHERE run_id='run-a'").first()).content,text(0));
  await db.prepare("DELETE FROM member WHERE id='member-author'").run();
  f.setActor('viewer');assert.equal((await call(sharePath)).body.author_display.kind,'left');
  await db.prepare("INSERT INTO member (id,organization_id,user_id,role,created_at) VALUES ('member-author-new','garden-a','author','member',?)").bind(NOW).run();
  await db.prepare("INSERT INTO membership_states (member_id,organization_id,user_id,status,version,created_at_ms,updated_at_ms) VALUES ('member-author-new','garden-a','author','active',1,?,?)").bind(NOW,NOW).run();
  f.setActor('author');assert.equal((await call(restrictedPath)).status,404);
  assert.equal((await call(sharePath)).body.viewer_is_author,false,'再入園しても退園前の共有の作成者として扱わない');
  assert.equal((await call(sharePath,{method:'DELETE',key:'rejoined-remove-0001',body:{}})).status,404);
  f.setActor('manager');assert.equal((await call(sharePath,{method:'DELETE',key:'manager-remove-0001',body:{}})).status,400);
  const removal=await call(sharePath,{method:'DELETE',key:'manager-remove-0002',body:{reason:'個人情報のため'}});assert.equal(removal.status,200);assert.equal(removal.body.content,null);
  assert.deepEqual(await call(sharePath,{method:'DELETE',key:'manager-remove-0002',body:{reason:'個人情報のため'}}),removal);
  assert.equal((await call(sharePath)).status,404);
  const audit=await db.prepare("SELECT result FROM audit_logs WHERE target_id=? AND action='shared_artifact.revoked'").bind(shared.body.id).first();
  assert.equal(JSON.parse(audit.result).reason,'個人情報のため');
  await db.prepare("DELETE FROM ai_runs WHERE id='run-a'").run();
  assert.equal((await call(restrictedPath)).status,200,'元run削除後もsnapshotは独立');
  await db.prepare("UPDATE shared_artifacts SET created_at=?,retention_expires_at=? WHERE id=?").bind(new Date(NOW-86400000*2).toISOString(),new Date(NOW-1).toISOString(),restricted.body.id).run();
  assert.equal((await call(restrictedPath)).status,404);
});

test('D1: 発達特性サポートの結果は、園の全員へは共有できず、管理者への共有は園長・副管理者・本人だけが一覧と詳細で見られる',async(t)=>{
  const f=await fixture(t);const {db,call}=f;
  await db.prepare("UPDATE ai_runs SET feature_id='hattatsu' WHERE id='run-a'").run();
  await db.prepare("UPDATE ai_run_results SET content=? WHERE run_id='run-a'").bind(JSON.stringify(HATTATSU_FIXTURES[0].draft)).run();
  const created=await call('/artifacts/result-a/drafts',{method:'POST',key:'create-hattatsu-0001'});assert.equal(created.status,201);
  const share=(visibility,key)=>call('/artifacts/result-a/shares',{method:'POST',key,body:{visibility,draft_revision:1,draft_id:created.body.id}});
  const count=async()=>(await db.prepare('SELECT COUNT(*) AS n FROM shared_artifacts').first()).n;
  const everyone=await share('organization','share-hattatsu-0001');
  assert.deepEqual(everyone,{status:400,body:{code:'SHARE_VISIBILITY_NOT_ALLOWED',message:'対象と入力内容を確認してください。'}});
  assert.equal(await count(),0);
  f.setActor('viewer');assert.equal((await share('organization','share-hattatsu-0002')).status,404,'他人の結果があるかどうかを、断り方の違いで知らせない');
  f.setActor('author');
  const shared=await share('administrators','share-hattatsu-0003');assert.equal(shared.status,201);assert.equal(await count(),1);
  const seen=async(actor)=>{f.setActor(actor);const lists=await Promise.all(['','?visibility=administrators','?visibility=organization'].map(query=>call(`/organizations/garden-a/shared-artifacts${query}`)));
    return [(await call(`/shared-artifacts/${shared.body.id}`)).status,...lists.map(({body})=>body.items.length)];};
  assert.deepEqual(await seen('viewer'),[404,0,0,0]);
  assert.deepEqual(await seen('author'),[200,1,1,0]);
  assert.deepEqual(await seen('manager'),[200,1,1,0]);
  f.setActor('viewer');assert.equal((await call(`/shared-artifacts/${shared.body.id}`,{method:'DELETE',key:'remove-hattatsu-001',body:{reason:'見たい'}})).status,404);
  await db.prepare("UPDATE member SET role='admin' WHERE id='member-viewer'").run();
  assert.deepEqual(await seen('viewer'),[200,1,1,0]);
});

test('D1: bodyなし・snapshot元ID・画像拒否・キー競合と期限境界を閉じる',async(t)=>{
  const f=await fixture(t);const {db,call}=f;
  assert.equal((await call('/artifacts/result-a/drafts',{method:'POST',key:'create-body-denied-001',body:{text:'ignored'}})).status,400);
  const created=await call('/artifacts/result-a/drafts',{method:'POST',key:'create-security-0001'});assert.equal(created.status,201);
  const draft=created.body;
  assert.equal((await call('/artifacts/result-a/shares',{method:'POST',key:'share-security-0001',body:{visibility:'organization',draft_revision:1,draft_id:'other-draft'}})).status,404);
  assert.equal((await call('/artifacts/result-a/shares',{method:'POST',key:'share-security-0002',body:{visibility:'organization',draft_revision:2}})).status,409);
  assert.equal((await call('/artifacts/result-a/shares',{method:'POST',key:'create-security-0001',body:{visibility:'organization',draft_revision:1}})).status,409);
  await db.prepare("INSERT INTO ai_runs (id,organization_id,user_id,feature_id,operation,idempotency_key,payload_fingerprint,status,settlement_status,result_reference,created_at,updated_at) VALUES ('run-image','garden-a','author','illust','image-run','image-key','image-fingerprint','succeeded','settled','image-artifact',?,?)").bind(new Date(NOW).toISOString(),new Date(NOW).toISOString()).run();
  await db.prepare("INSERT INTO artifacts (id,run_id,organization_id,user_id,kind,file_id,content_type,width,height,byte_length,retention_expires_at,created_at) VALUES ('image-artifact','run-image','garden-a','author','image',NULL,'image/png',1024,1024,1,?,?)").bind(new Date(NOW+86400000).toISOString(),new Date(NOW).toISOString()).run();
  for(const endpoint of ['drafts','shares'])assert.equal((await call(`/artifacts/image-artifact/${endpoint}`,{method:'POST',key:`image-rejected-key-${endpoint}`,...(endpoint==='shares'?{body:{visibility:'organization',draft_revision:1}}:{})})).status,400);
  assert.equal((await call('/organizations/garden-missing/shared-artifacts')).status,404);
  await db.prepare("UPDATE content_idempotency_records SET created_at=?,retention_expires_at=? WHERE idempotency_key='create-security-0001'").bind(new Date(NOW-86400000).toISOString(),new Date(NOW-1).toISOString()).run();
  const expired=await call('/artifacts/result-a/drafts',{method:'POST',key:'create-security-0001'});assert.equal(expired.status,409);assert.equal(expired.body.code,'IDEMPOTENCY_RESULT_EXPIRED');
  assert.equal((await call(`/drafts/${draft.id}`,{origin:'http://untrusted.test'})).status,403);
  await db.prepare("UPDATE session SET expires_at=? WHERE id='session-author'").bind(NOW).run();
  assert.equal((await call(`/drafts/${draft.id}`)).status,401);
});


test('選択園が別園なら両園所属でも本文操作を副作用前に拒否する', async(t)=>{
  const f=await fixture(t);
  await f.db.batch([
    f.db.prepare("INSERT INTO organization (id,name,slug,created_at) VALUES ('garden-b','園B','garden-b',?)").bind(NOW),
    f.db.prepare("INSERT INTO organization_states (organization_id,status,version,created_at_ms,updated_at_ms) VALUES ('garden-b','active',1,?,?)").bind(NOW,NOW),
    f.db.prepare("INSERT INTO member (id,organization_id,user_id,role,created_at) VALUES ('member-b','garden-b','author','member',?)").bind(NOW),
    f.db.prepare("INSERT INTO membership_states (member_id,organization_id,user_id,status,version,created_at_ms,updated_at_ms) VALUES ('member-b','garden-b','author','active',1,?,?)").bind(NOW,NOW)
  ]);
  const response=await f.call('/artifacts/result-a/drafts',{method:'POST',key:'cross-garden-key-001',organizationId:'garden-b'});
  assert.equal(response.status,404);
  assert.equal((await f.db.prepare('SELECT count(*) AS n FROM drafts').first()).n,0);
  const created=await f.call('/artifacts/result-a/drafts',{method:'POST',key:'correct-garden-key-001'});
  assert.equal(created.status,201); const draft=created.body; const path=`/drafts/${draft.id}`;
  for(const endpoint of [path,`${path}/versions`]) assert.equal((await f.call(endpoint,{organizationId:'garden-b'})).status,404);
  assert.equal((await f.call(path,{method:'PUT',key:'cross-save-draft-0001',organizationId:'garden-b',body:{expected_revision:1,text:text(55),create_version:true}})).status,404);
  assert.equal((await f.call('/artifacts/result-a/shares',{method:'POST',key:'cross-share-draft-001',organizationId:'garden-b',body:{draft_revision:1,visibility:'organization'}})).status,404);
  assert.equal((await f.db.prepare('SELECT count(*) AS n FROM shared_artifacts').first()).n,0);
  assert.equal((await f.db.prepare('SELECT revision FROM drafts WHERE id=?').bind(draft.id).first()).revision,1);

});


test('D1: 明示引継ぎは新規Draftだけに適用し、reloadの古いseedで保存済み本文を上書きしない', async(t)=>{
  const {db,call}=await fixture(t);
  for(const feature of TEXT_FIELD_FEATURE_IDS) {
    const runId=`seed-run-${feature}`, artifactId=`seed-result-${feature}`;
    const original=JSON.stringify(Object.fromEntries(TEXT_FIELDS[feature].map(field=>[field,`AI原文 ${field}`])));
    const seed=JSON.stringify(Object.fromEntries(TEXT_FIELDS[feature].map((field,index)=>[field,index===0?'':` 保持した編集 ${field}\n\n末尾  `])));
    await db.prepare("INSERT INTO ai_runs (id,organization_id,user_id,feature_id,operation,idempotency_key,payload_fingerprint,status,settlement_status,result_reference,created_at,updated_at) VALUES (?,'garden-a','author',?,'run',?,?,'succeeded','settled',?,?,?)").bind(runId,feature,runId,runId,artifactId,new Date(NOW).toISOString(),new Date(NOW).toISOString()).run();
    await db.prepare("INSERT INTO ai_run_results (run_id,organization_id,user_id,result_reference,content,retention_expires_at,created_at) VALUES (?,'garden-a','author',?,?,?,?)").bind(runId,artifactId,original,new Date(NOW+86400000).toISOString(),new Date(NOW).toISOString()).run();
    const endpoint=`/artifacts/${artifactId}/drafts`, key=`seed-create-${feature}-0001`;
    const created=await call(endpoint,{method:'POST',key,body:{initial_text:seed}});
    assert.equal(created.status,201,JSON.stringify(created));
    assert.equal(created.body.text,seed); assert.equal(created.body.revision,1);
    assert.deepEqual(await call(endpoint,{method:'POST',key,body:{initial_text:seed}}),created);
    assert.equal((await call(endpoint,{method:'POST',key,body:{initial_text:original}})).status,409);
    const draftPath=`/drafts/${created.body.id}`;
    assert.equal((await call(`${draftPath}/versions`)).body.items.length,0);
    const edited=JSON.stringify(Object.fromEntries(TEXT_FIELDS[feature].map(field=>[field,` サーバー保存済み ${field}\n `])));
    const saved=await call(draftPath,{method:'PUT',key:`seed-save-${feature}-0001`,body:{expected_revision:1,text:edited}});
    assert.equal(saved.status,200);
    const reloaded=await call(endpoint,{method:'POST',key:`seed-reload-${feature}-0001`,body:{initial_text:seed}});
    assert.equal(reloaded.status,201); assert.equal(reloaded.body.text,edited); assert.equal(reloaded.body.revision,2);
    assert.equal((await call(endpoint,{method:'POST',key,body:{initial_text:seed}})).status,409,'更新後に当時本文を再構成できないreceiptは再実行せず閉じる');
    assert.equal((await db.prepare('SELECT content FROM ai_run_results WHERE run_id=?').bind(runId).first()).content,original);
  }
});

test('本文なしの下書き作成は、Workerが長さ0のストリームとして渡しても201になる',async(t)=>{
  const {call}=await fixture(t);
  const created=await call('/artifacts/result-a/drafts',{method:'POST',emptyBody:true,key:'create-empty-stream-01'});
  assert.equal(created.status,201);
  assert.equal(created.body.artifact_id,'result-a');
  assert.equal((await call('/artifacts/result-a/drafts',{method:'POST',body:{},key:'create-empty-object-01'})).status,400);
});

test('D1: 共有の保持期限は園の会話保持期間に従う', async (t) => {
  const f = await fixture(t);
  const { db, call } = f;
  await db.prepare("INSERT INTO organization_retention_policies (organization_id, conversation_days, version, updated_at) VALUES ('garden-a', 90, 1, ?)").bind(new Date(NOW).toISOString()).run();
  const draft = await call('/artifacts/result-a/drafts', { method: 'POST', key: 'retention-draft-key-01' });
  assert.equal(draft.status, 201);
  const shared = await call('/artifacts/result-a/shares', { method: 'POST', key: 'retention-share-key-01', body: { visibility: 'organization', draft_revision: draft.body.revision } });
  assert.equal(shared.status, 201);
  assert.equal(shared.body.retention_expires_at, new Date(NOW + 90 * 86400000).toISOString());
});

test('D1: 短縮の発効日時を過ぎた下書きと共有は、定期処理の前でも読めない', async (t) => {
  const f = await fixture(t);
  const { db, call } = f;
  const draft = await call('/artifacts/result-a/drafts', { method: 'POST', key: 'lapsed-draft-key-0001' });
  assert.equal(draft.status, 201);
  const shared = await call('/artifacts/result-a/shares', { method: 'POST', key: 'lapsed-share-key-0001', body: { visibility: 'organization', draft_revision: draft.body.revision } });
  assert.equal(shared.status, 201);
  const old = new Date(NOW - 40 * 86400000).toISOString();
  await db.prepare('UPDATE drafts SET created_at = ?, updated_at = ? WHERE id = ?').bind(old, old, draft.body.id).run();
  await db.prepare('UPDATE shared_artifacts SET created_at = ? WHERE id = ?').bind(old, shared.body.id).run();
  assert.equal((await call(`/drafts/${draft.body.id}`)).status, 200);
  assert.equal((await call(`/shared-artifacts/${shared.body.id}`)).status, 200);
  assert.equal((await call('/organizations/garden-a/shared-artifacts')).body.items.length, 1);
  await db.prepare(`INSERT INTO organization_retention_policies
    (organization_id, conversation_days, pending_days, pending_effective_at, pending_requested_at, pending_requested_by_user_id, version, updated_at)
    VALUES ('garden-a', 365, 30, ?, ?, 'manager', 1, ?)`).bind(new Date(NOW).toISOString(), new Date(NOW - 7 * 86400000).toISOString(), new Date(NOW - 7 * 86400000).toISOString()).run();
  assert.equal((await call(`/drafts/${draft.body.id}`)).status, 404);
  assert.equal((await call(`/shared-artifacts/${shared.body.id}`)).status, 404);
  assert.equal((await call('/organizations/garden-a/shared-artifacts')).body.items.length, 0);
  assert.equal((await db.prepare('SELECT retention_expires_at FROM drafts WHERE id = ?').bind(draft.body.id).first()).retention_expires_at, new Date(NOW + 86400000).toISOString(), '保存済みの期限は定期処理まで書き換えない');
});

test('D1: 期限切れの共有は、定時処理が行を消す前と後で、開く・一覧・解除・再送の応答が変わらない', async (t) => {
  const { db, call, setActor } = await fixture(t);
  const draft = await call('/artifacts/result-a/drafts', { method: 'POST', key: 'expired-draft-key-001' });
  const share = (key) => call('/artifacts/result-a/shares', { method: 'POST', key, body: { visibility: 'organization', draft_revision: draft.body.revision } });
  const [active, revoked] = [await share('expired-share-key-001'), await share('expired-share-key-002')];
  assert.deepEqual([active.status, revoked.status], [201, 201]);
  const pathOf = (shared) => `/shared-artifacts/${shared.body.id}`;
  const remove = (shared, key) => call(pathOf(shared), { method: 'DELETE', key, body: { reason: '期限の確認' } });
  assert.equal((await remove(revoked, 'expired-remove-key-01')).status, 200);
  await db.prepare('UPDATE shared_artifacts SET created_at = ?, retention_expires_at = ?')
    .bind(new Date(NOW - 366 * 86400000).toISOString(), new Date(NOW - 1).toISOString()).run();
  const observe = async () => {
    const seen = {};
    for (const actor of ['author', 'viewer', 'manager']) {
      setActor(actor);
      seen[actor] = {
        open: await call(pathOf(active)), openRevoked: await call(pathOf(revoked)), openOtherGarden: await call(pathOf(active), { organizationId: 'garden-b' }),
        list: await call('/organizations/garden-a/shared-artifacts'),
        remove: await remove(active, `late-remove-${actor}-0001`), removeAgain: await remove(revoked, 'expired-remove-key-01'),
      };
    }
    setActor('author');
    return { ...seen, shareAgain: await share('expired-share-key-001') };
  };
  const before = await observe();

  assert.equal((await purgeExpiredBodies(db, NOW)).shares, 2);

  assert.deepEqual(await observe(), before);
  assert.deepEqual([before.viewer.open.status, before.author.removeAgain.status, before.viewer.list.body.items.length], [404, 409, 0]);
});

test('D1: 解除した共有は30日後に定時処理で消え、解除の再送の応答はその前後で変わらない', async (t) => {
  const { db, call, setNow } = await fixture(t);
  const draft = await call('/artifacts/result-a/drafts', { method: 'POST', key: 'revoked-draft-key-001' });
  const shared = await call('/artifacts/result-a/shares', { method: 'POST', key: 'revoked-share-key-001', body: { visibility: 'organization', draft_revision: draft.body.revision } });
  const path = `/shared-artifacts/${shared.body.id}`;
  const remove = () => call(path, { method: 'DELETE', key: 'revoked-remove-key-01', body: {} });
  assert.equal((await remove()).status, 200);
  const deletedAt = NOW + 30 * 86400000;

  assert.equal((await purgeExpiredBodies(db, deletedAt - 1)).shares, 0);
  setNow(deletedAt);
  await db.prepare('UPDATE session SET created_at = ?1, updated_at = ?1, expires_at = ?1 + 60000').bind(deletedAt).run();
  const observe = async () => ({ open: await call(path), removeAgain: await remove() });
  const before = await observe();
  assert.equal((await purgeExpiredBodies(db, deletedAt)).shares, 1);

  assert.deepEqual(await observe(), before);
  assert.deepEqual([before.open.status, before.removeAgain.status], [404, 409]);
});

test('D1: 期限を決めた後に保持期間が変わったら、共有も下書きも保存しない', async (t) => {
  const f = await fixture(t);
  const { db, call } = f;
  const draft = await call('/artifacts/result-a/drafts', { method: 'POST', key: 'raced-draft-key-00001' });
  assert.equal(draft.status, 201);
  f.interceptNextMutation("INSERT INTO organization_retention_policies (organization_id, conversation_days, version, updated_at) VALUES ('garden-a', 30, 1, '2027-01-01T00:00:00.000Z')");
  const shared = await call('/artifacts/result-a/shares', { method: 'POST', key: 'raced-share-key-00001', body: { visibility: 'organization', draft_revision: draft.body.revision } });
  assert.deepEqual({ status: shared.status, code: shared.body.code }, { status: 409, code: 'REVISION_CONFLICT' });
  assert.equal((await db.prepare('SELECT COUNT(*) AS count FROM shared_artifacts').first()).count, 0);
  const retried = await call('/artifacts/result-a/shares', { method: 'POST', key: 'raced-share-key-00002', body: { visibility: 'organization', draft_revision: draft.body.revision } });
  assert.equal(retried.status, 201);
  assert.equal(retried.body.retention_expires_at, new Date(NOW + 30 * 86400000).toISOString(), '再送では新しい保持期間で期限を決める');

  await db.prepare('DELETE FROM drafts').run();
  f.interceptNextMutation("UPDATE ai_run_results SET retention_expires_at = '2027-01-20T08:00:00.000Z' WHERE run_id = 'run-a'");
  const raced = await call('/artifacts/result-a/drafts', { method: 'POST', key: 'raced-draft-key-00002' });
  assert.deepEqual({ status: raced.status, code: raced.body.code }, { status: 409, code: 'REVISION_CONFLICT' });
  assert.equal((await db.prepare('SELECT COUNT(*) AS count FROM drafts').first()).count, 0, '元の結果の期限が変わったら古い期限を写さない');
});

const iso = (ms) => new Date(ms).toISOString();
async function insertRun(db,{id,feature='mail',status='succeeded',settlement='settled',resultReference}){
  await db.prepare("INSERT INTO ai_runs (id,organization_id,user_id,feature_id,operation,idempotency_key,payload_fingerprint,status,settlement_status,result_reference,created_at,updated_at) VALUES (?,'garden-a','author',?,'run',?,'fingerprint',?,?,?,?,?)").bind(id,feature,`${id}-key`,status,settlement,resultReference,iso(NOW),iso(NOW)).run();
}
async function insertTextArtifact(db,{id,feature='mail',content=text(0),status,settlement}){
  await insertRun(db,{id:`run-${id}`,feature,status,settlement,resultReference:id});
  await db.prepare("INSERT INTO ai_run_results (run_id,organization_id,user_id,result_reference,content,retention_expires_at,created_at) VALUES (?,'garden-a','author',?,?,?,?)").bind(`run-${id}`,id,content,iso(NOW+86400000),iso(NOW)).run();
}
async function insertImageArtifact(db,{id,fileStatus='ready',fileRetentionMs=NOW+86400000,artifactRetentionMs=NOW+86400000}){
  await insertRun(db,{id:`run-${id}`,feature:'illust',resultReference:id});
  const verified=fileStatus==='ready'||fileStatus==='deleted';
  await db.prepare("INSERT INTO private_files (id,object_key,organization_id,owner_user_id,status,extension,content_type,max_bytes,upload_expires_at_ms,retention_expires_at_ms,object_version,object_etag,size_bytes,sha256,created_at_ms,updated_at_ms,deleted_at_ms) VALUES (?,?,'garden-a','author',?,'png','image/png',1024,?,?,?,?,?,?,?,?,?)")
    .bind(`file-${id}`,`objects/${id}.png`,fileStatus,NOW,fileRetentionMs,verified?'v1':null,verified?'etag':null,verified?1:null,verified?'0'.repeat(64):null,NOW-1000,NOW-1000,fileStatus==='deleted'?NOW-500:null).run();
  await db.prepare("INSERT INTO artifacts (id,run_id,organization_id,user_id,kind,file_id,content_type,width,height,byte_length,retention_expires_at,created_at) VALUES (?,?,'garden-a','author','image',?,'image/png',1024,1024,1,?,?)").bind(id,`run-${id}`,`file-${id}`,iso(artifactRetentionMs),iso(NOW-1000)).run();
}
async function joinSecondGarden(db){
  await db.prepare("INSERT INTO organization (id,name,slug,created_at) VALUES ('garden-b','別の園','garden-b',?)").bind(NOW).run();
  await db.prepare("INSERT INTO organization_states (organization_id,status,version,created_at_ms,updated_at_ms) VALUES ('garden-b','active',1,?,?)").bind(NOW,NOW).run();
  await db.prepare("INSERT INTO member (id,organization_id,user_id,role,created_at) VALUES ('member-author-b','garden-b','author','member',?)").bind(NOW).run();
  await db.prepare("INSERT INTO membership_states (member_id,organization_id,user_id,status,version,created_at_ms,updated_at_ms) VALUES ('member-author-b','garden-b','author','active',1,?,?)").bind(NOW,NOW).run();
}

test('D1: getArtifact は本人のテキストと画像だけを返し、共有の対象者・別の園・チャットの回答は404にする',async(t)=>{
  const f=await fixture(t);const {db,call}=f;
  const own=await call('/artifacts/result-a');
  assert.equal(own.status,200,JSON.stringify(own));
  assert.deepEqual(own.body,{id:'result-a',organization_id:'garden-a',kind:'text',content:text(0),file_id:null});
  assert.equal((await call('/artifacts/result-a?include=share')).status,400);
  assert.equal((await call('/artifacts/result-a',{origin:'http://untrusted.test'})).status,403);
  assert.equal((await call('/artifacts/missing-artifact')).status,404);
  const draft=(await call('/artifacts/result-a/drafts',{method:'POST',key:'artifact-get-draft-0001'})).body;
  const shared=await call('/artifacts/result-a/shares',{method:'POST',key:'artifact-get-share-0001',body:{visibility:'organization',draft_revision:draft.revision}});
  assert.equal(shared.status,201);
  await insertImageArtifact(db,{id:'image-ready'});
  assert.deepEqual((await call('/artifacts/image-ready')).body,{id:'image-ready',organization_id:'garden-a',kind:'image',content:null,file_id:'file-image-ready'});
  for(const actor of ['viewer','manager']){
    f.setActor(actor);
    assert.equal((await call(`/shared-artifacts/${shared.body.id}`)).status,200,'共有の内容は getShare で読める');
    for(const id of ['result-a','image-ready']){
      const denied=await call(`/artifacts/${id}`);
      assert.equal(denied.status,404,`${actor} は共有されていても ${id} を読めない`);
      assert.equal(denied.body.code,'CONTENT_NOT_FOUND');
    }
  }
  f.setActor('author');
  await insertTextArtifact(db,{id:'chat-answer',feature:'unlimited',content:'回答'});
  assert.equal((await call('/artifacts/chat-answer')).status,404,'チャットの回答は Artifact にしない');
  await insertImageArtifact(db,{id:'result-a'});
  assert.equal((await call('/artifacts/result-a')).status,404,'テキストと画像で同じIDが2件見つかったら1件に決めない');
  await joinSecondGarden(db);
  assert.equal((await call('/artifacts/image-ready',{organizationId:'garden-b'})).status,404,'別の園を選んでいると読めない');
});

test('D1: getArtifact は実行未完了・保持期限切れ・画像ファイル消失・退園後を404、壊れた本文を503にする',async(t)=>{
  const f=await fixture(t);const {db,call}=f;
  await insertTextArtifact(db,{id:'text-running',status:'running',settlement:'not_started'});
  await insertTextArtifact(db,{id:'text-reconciling',settlement:'reconciliation_pending'});
  await insertTextArtifact(db,{id:'text-broken',content:'{}'});
  assert.equal((await call('/artifacts/text-running')).status,404,'成功していない実行の結果は読めない');
  assert.equal((await call('/artifacts/text-reconciling')).status,200);
  assert.equal((await call('/artifacts/text-broken')).status,503);
  await insertImageArtifact(db,{id:'image-ready'});
  await insertImageArtifact(db,{id:'image-pending',fileStatus:'pending'});
  await insertImageArtifact(db,{id:'image-deleted',fileStatus:'deleted'});
  await insertImageArtifact(db,{id:'image-file-expired',fileRetentionMs:NOW});
  await insertImageArtifact(db,{id:'image-expired',artifactRetentionMs:NOW});
  for(const id of ['image-pending','image-deleted','image-file-expired','image-expired'])assert.equal((await call(`/artifacts/${id}`)).status,404,`${id} は読めない`);
  await db.prepare("UPDATE artifacts SET file_id=NULL WHERE id='image-deleted'").run();
  assert.equal((await call('/artifacts/image-deleted')).status,404,'ファイルの行が消えた画像は読めない');
  await db.prepare(`INSERT INTO organization_retention_policies
    (organization_id, conversation_days, pending_days, pending_effective_at, pending_requested_at, pending_requested_by_user_id, version, updated_at)
    VALUES ('garden-a', 365, 30, ?, ?, 'manager', 1, ?)`).bind(iso(NOW),iso(NOW-7*86400000),iso(NOW-7*86400000)).run();
  await db.prepare("UPDATE ai_run_results SET created_at=? WHERE result_reference='text-reconciling'").bind(iso(NOW-40*86400000)).run();
  assert.equal((await call('/artifacts/text-reconciling')).status,404,'保持期間の短縮が発効したテキストは読めない');
  assert.equal((await call('/artifacts/result-a')).status,200);
  await db.prepare("UPDATE ai_run_results SET created_at=?,retention_expires_at=? WHERE result_reference='result-a'").bind(iso(NOW-2*86400000),iso(NOW)).run();
  assert.equal((await call('/artifacts/result-a')).status,404,'保持期限を過ぎたテキストは読めない');
  assert.equal((await call('/artifacts/image-ready')).status,200);
  await db.prepare("DELETE FROM member WHERE id='member-author'").run();
  for(const id of ['image-ready','text-broken'])assert.equal((await call(`/artifacts/${id}`)).status,404,`退園後は ${id} を読めず、本文の状態も知らせない`);
  await db.prepare("UPDATE session SET expires_at=? WHERE id='session-author'").bind(NOW).run();
  assert.equal((await call('/artifacts/image-ready')).status,401);
});

test('D1: 劇脚本は台本の構造で下書き・版・共有を通し、構造の違う本文は400にする', async (t) => {
  const f=await fixture(t);const {db,call}=f;
  const [first,second]=GEKI_FIXTURES;
  const iso=new Date(NOW).toISOString();
  await db.prepare("INSERT INTO ai_runs (id,organization_id,user_id,feature_id,operation,idempotency_key,payload_fingerprint,status,settlement_status,result_reference,created_at,updated_at) VALUES ('run-geki','garden-a','author','geki','run','run-geki-key','fingerprint-geki','succeeded','settled','result-geki',?,?)").bind(iso,iso).run();
  await db.prepare("INSERT INTO ai_run_results (run_id,organization_id,user_id,result_reference,content,retention_expires_at,created_at) VALUES ('run-geki','garden-a','author','result-geki',?,?,?)").bind(JSON.stringify(first.draft),new Date(NOW+86400000).toISOString(),iso).run();
  assert.equal((await call('/artifacts/result-geki/drafts',{method:'POST',key:'geki-seed-key-00001',body:{initial_text:text(1)}})).status,400,'メールの形の本文では作らない');
  const created=await call('/artifacts/result-geki/drafts',{method:'POST',key:'geki-draft-key-00001'});
  assert.equal(created.status,201);assert.equal(created.body.feature_id,'geki');assert.deepEqual(JSON.parse(created.body.text),first.draft);
  const path=`/drafts/${created.body.id}`;
  for (const [n,bad] of [[1,text(2)],[2,JSON.stringify({...second.draft,title:' '})],[3,JSON.stringify({...second.draft,cast:[{...second.draft.cast[0],count:0}]})]]) {
    assert.equal((await call(path,{method:'PUT',key:`geki-bad-save-${String(n).padStart(4,'0')}`,body:{expected_revision:1,text:bad}})).status,400,bad);
  }
  const saved=await call(path,{method:'PUT',key:'geki-save-key-000001',body:{expected_revision:1,text:JSON.stringify(second.draft),create_version:true}});
  assert.equal(saved.status,200);assert.equal(saved.body.revision,2);
  assert.deepEqual((await call(`${path}/versions`)).body.items.map(item=>[item.version,JSON.parse(item.text).title]),[[1,second.draft.title]]);
  const shared=await call('/artifacts/result-geki/shares',{method:'POST',key:'geki-share-key-00001',body:{visibility:'organization',draft_revision:2,draft_id:created.body.id}});
  assert.equal(shared.status,201);assert.equal(shared.body.feature_id,'geki');assert.deepEqual(JSON.parse(shared.body.content),second.draft);
  f.setActor('viewer');
  const viewed=await call(`/shared-artifacts/${shared.body.id}`);
  assert.equal(viewed.status,200);assert.deepEqual(JSON.parse(viewed.body.content),second.draft);
});
