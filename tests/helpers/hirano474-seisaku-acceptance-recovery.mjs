import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {writeFile,mkdir,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {SEISAKU_FIXTURES,SEISAKU_OUTPUT_FIELDS} from '../../packages/contracts/dist/index.js';
const [command, target, directory, ...options] = process.argv.slice(2);
// Full recovery checks use real buffered local HTTP; only delivery is faulted.
if (['recover', 'query', 'quota', 'verify-recovery-d1'].includes(command)) {
  await recoveryMain();
  process.exit(process.exitCode ?? 0);
}
async function recoveryMain() {
  assert.ok(directory?.startsWith('/'), 'absolute evidence directory required');
  await mkdir(directory, {recursive:true});
  const file = name => directory.replace(/\/$/u, '') + '/' + name;
  const write = (name,value) => writeFile(file(name),JSON.stringify(value,null,2));
  if (command === 'verify-recovery-d1') {
    const report=JSON.parse(await readFile(file('recovery-result.json'),'utf8'));
    const lines=(await readFile(target,'utf8')).split('\n').filter(x=>x.startsWith('{')).map(x=>JSON.parse(x));
    const evidence=lines.filter(x=>x.browserD1Evidence).at(-1)?.browserD1Evidence;
    assert.ok(lines.some(x=>x.fixtureStopped&&x.disposed));assert.ok(evidence);assert.equal(report.ok,true);
    assert.deepEqual(evidence.sourceVersion.head,report.sourceVersion.head);assert.equal(evidence.sourceVersion.dirty,report.sourceVersion.dirty);
    const requests=report.cases.flatMap(x=>x.requests).filter(x=>x.status===202);
    const ids=[...new Set(requests.map(x=>x.response.run_id))];
    assert.equal(evidence.values.ai_runs.length,ids.length);assert.equal(evidence.providerCalls,ids.length);
    for(const id of ids){const run=evidence.values.ai_runs.find(x=>x.id===id);assert.ok(run);assert.equal(run.status,'succeeded');assert.equal(run.feature_id,'seisaku');
      const accepted=requests.filter(x=>x.response.run_id===id);assert.equal(new Set(accepted.map(x=>x.key)).size,1);assert.equal(new Set(accepted.map(x=>x.bodySha256)).size,1);
      assert.equal(run.idempotency_key,accepted[0].key);assert.equal(run.parent_run_id,accepted[0].response.parent_run_id??null);
      const reservation=evidence.values.quota_reservations.find(x=>x.run_id===id);assert.equal(reservation?.consumed_user_credits,1);assert.equal(reservation?.held_user_credits,0);assert.equal(reservation?.held_provider_cost_jpy_micros,0);const result=evidence.values.ai_run_results.find(x=>x.run_id===id);assert.ok(result);assert.deepEqual(JSON.parse(result.content),SEISAKU_FIXTURES[0].draft);
    }
    const checked=[];
    for(const item of report.cases){if(!item.finalDraft)continue;const draft=evidence.values.drafts.find(x=>x.id===item.finalDraft.id);assert.ok(draft);assert.equal(draft.text,item.finalDraft.text);assert.equal(draft.revision,item.finalDraft.revision);checked.push({draftId:draft.id,revision:draft.revision,text:draft.text});
      if(item.versionNumbers){const versions=evidence.values.artifact_versions.filter(x=>x.draft_id===draft.id).map(x=>x.version).sort((a,b)=>b-a);assert.deepEqual(versions,item.versionNumbers);}
      if(item.snapshot){const snap=evidence.values.shared_artifacts.find(x=>x.id===item.snapshot.id);assert.ok(snap);assert.equal(snap.text,item.snapshot.content);}
    }
    const result={ok:true,head:report.sourceVersion.head,syntheticProviderCalls:evidence.providerCalls,uniqueRuns:ids,syntheticConsumedCredits:ids.length,checked,disposed:true};await write('recovery-d1.json',result);console.log(JSON.stringify(result));return;
  }
  const url=new URL(target);assert.equal(url.hostname,'127.0.0.1');assert.equal(url.protocol,'http:');const origin=url.origin;
  const require=createRequire(import.meta.url);const {chromium}=require('/Users/norihitohirano/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
  const browser=await chromium.launch({headless:true,executablePath:'/Users/norihitohirano/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell',slowMo:30});
  const report={ok:false,sourceVersion:{head:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),dirty:execFileSync('git',['status','--porcelain'],{encoding:'utf8'}).trim()!=='',node:process.version},mode:command,cases:[]};
  const labels={title:'タイトル',materials:'材料',preparation:'準備',steps:'手順',duration:'時間',aim:'ねらい',safety_notes:'安全注意',how_to_play:'遊び方',arrangement:'アレンジ'};
  const seed={title:'  受付復旧の題  ',materials:'材料１\n材料２  ',preparation:'  ',steps:'手順１\n\n手順２  ',duration:'  20分  ',aim:'ねらい\n  続き',safety_notes:'  安全注意  ',how_to_play:'遊び方\n続き  ',arrangement:''};
  const hash=x=>createHash('sha256').update(x).digest('hex');
  const note=(value,name,data={})=>{value.steps.push({name,at:new Date().toISOString(),...data});console.log(JSON.stringify({case:value.name,name,...data}));};
  async function one(name,scenario){
    const dir=file(name);await mkdir(dir,{recursive:true});const value={name,steps:[],requests:[],gets:[],draftCreates:[],errors:[]};report.cases.push(value);
    const context=await browser.newContext({viewport:{width:1280,height:800},permissions:['clipboard-read','clipboard-write'],recordVideo:{dir,size:{width:1280,height:800}}});
    const page=await context.newPage();page.setDefaultTimeout(45000);page.on('pageerror',e=>value.errors.push(e.message));page.on('dialog',d=>void d.accept());
    let drop=0,beforeDrop=0,dropGet=0,closing=false,holdAccepted=null;
    await context.route('**/*',async route=>{const request=route.request(),u=new URL(request.url());
      if(u.origin!==origin&&!['blob:','data:'].includes(u.protocol))return route.abort('blockedbyclient');
      if(u.origin!==origin||!u.pathname.startsWith('/api/'))return route.continue();
      const runPost=request.method()==='POST'&&/\/(?:ai-runs|regenerations)$/.test(u.pathname);
      const entry={path:u.pathname,method:request.method(),key:request.headers()['idempotency-key'],body:request.postData(),bodySha256:hash(request.postData()??'')};
      try{if(runPost&&beforeDrop>0){beforeDrop--;entry.delivery='aborted-before-server';value.requests.push(entry);return route.abort('failed');}
        const response=await route.fetch({timeout:60000,maxRedirects:0}),body=await response.body();entry.status=response.status();try{entry.response=JSON.parse(body.toString());}catch{entry.response=null;}
        if(runPost){value.requests.push(entry);if(drop>0){drop--;entry.delivery='lost-after-real-response';assert.equal(response.status(),202);return route.abort('failed');}if(holdAccepted!==null){const held=holdAccepted;holdAccepted=null;assert.equal(response.status(),202);entry.delivery='held-real-202';held.ready.resolve(entry);await held.release.promise;entry.delivery='released-after-committed-query';}}
        if(request.method()==='GET'&&/\/ai-runs\/[^/]+$/.test(u.pathname)){value.gets.push(entry);if(dropGet>0){dropGet--;entry.delivery='lost-after-real-response';assert.equal(response.status(),200);return route.abort('failed');}}
        if(request.method()==='POST'&&/\/artifacts\/[^/]+\/drafts$/.test(u.pathname))value.draftCreates.push(entry);
        await route.fulfill({response,body});
      }catch(e){holdAccepted?.ready.reject(e);if(!closing)value.errors.push(String(e));await route.abort('failed').catch(()=>{});}
    });
    const panel=page.getByRole('region',{name:'下書きの編集と保存',exact:true});const gardens=page.getByLabel('利用する園を選択');
    const unknown=page.getByText('受付の結果を確認できません。重複を避けるため、もう一度生成する操作を止めています。',{exact:true});
    const pending=()=>page.evaluate(()=>Object.entries(sessionStorage).filter(([k])=>k.includes('text-pending')));
    const readFields=async()=>Object.fromEntries(await Promise.all(SEISAKU_OUTPUT_FIELDS.map(async f=>[f,await panel.getByRole('textbox',{name:labels[f],exact:true}).inputValue()])));
    const fillFields=async(values,manual=false)=>{for(const f of SEISAKU_OUTPUT_FIELDS)await (manual?page.locator('#seisaku-'+f):panel.getByRole('textbox',{name:labels[f],exact:true})).fill(values[f]);};
    const saved=async()=>{await panel.getByText('下書きを保存しました。',{exact:true}).waitFor();await page.waitForFunction(()=>{const p=document.querySelector('section[aria-label="下書きの編集と保存"]');return p&&[...p.querySelectorAll('button')].find(b=>b.textContent==='版を保存')?.disabled===false;});};
    const input=async()=>{for(const [id,t]of Object.entries({'source-materials':SEISAKU_FIXTURES[0].input.sourceMaterials,'target-age':SEISAKU_FIXTURES[0].input.targetAge,season:SEISAKU_FIXTURES[0].input.season}))await page.locator('#seisaku-'+id).fill(t);await page.getByRole('button',{name:'確認へ進む',exact:true}).click();await page.getByRole('button',{name:'確認して続ける',exact:true}).click();};
    const get=async path=>{const r=await context.request.get(origin+'/api/v1'+path,{headers:{'X-Minori-Organization-Id':value.gardenId}});assert.equal(r.status(),200,path);return r.json();};
    const login=async()=>{await page.goto(origin+'/login');await page.locator('#email').fill('owner@example.test');await page.locator('#password').fill('local-only-preview-password');const wait=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/auth/sign-in/email');await page.getByRole('button',{name:'ログイン',exact:true}).click();assert.equal((await wait).status(),200);await page.goto(origin+'/ai/seisaku');await gardens.waitFor();const ids=await gardens.locator('option').evaluateAll(xs=>xs.map(x=>x.value));value.gardenId=ids[1];await gardens.selectOption(ids[1]);};
    const double=async name=>page.getByRole('button',{name,exact:true}).evaluate(b=>{b.click();b.click();});
    try{await login();await scenario({page,context,value,panel,gardens,unknown,pending,readFields,fillFields,saved,input,get,double,dropPosts:n=>{drop=n;},dropBefore:n=>{beforeDrop=n;},dropRunGet:n=>{dropGet=n;},holdNextAccepted:()=>{const ready=Promise.withResolvers(),release=Promise.withResolvers();holdAccepted={ready,release};return{ready:ready.promise,release:release.resolve};},note:(n,d)=>note(value,n,d)});assert.deepEqual(value.errors,[]);value.ok=true;await page.screenshot({path:dir+'/final.png',fullPage:true});}
    catch(e){value.error=e.stack;await page.screenshot({path:dir+'/failure.png',fullPage:true}).catch(()=>{});throw e;}
    finally{closing=true;await context.close();value.video=await page.video().path();await write('recovery-result.json',report);}
  }
  async function lifecycle(s){const {page,value,panel,saved,get,readFields,note}=s;const runId=new URL(page.url()).searchParams.get('runId');let draft=await get('/drafts/'+value.draftCreates.at(-1).response.id);const original=(await get('/ai-runs/'+runId)).result.content;assert.deepEqual(JSON.parse(original),SEISAKU_FIXTURES[0].draft);
    assert.equal((await get('/drafts/'+draft.id+'/versions')).items.length,0);
    await panel.getByRole('button',{name:'版を保存',exact:true}).click();await panel.getByText('保存版 1',{exact:false}).waitFor();await saved();draft=await get('/drafts/'+draft.id);const version1=draft.text;
    await page.reload();await saved();assert.equal(await s.gardens.inputValue(),value.gardenId);assert.deepEqual(await readFields(),JSON.parse(version1));assert.equal(new URL(page.url()).searchParams.get('runId'),runId);
    await panel.getByRole('textbox',{name:'手順',exact:true}).fill('復元前の変更');await page.waitForTimeout(900);await saved();assert.equal((await get('/drafts/'+draft.id+'/versions')).items.length,1);await panel.getByRole('button',{name:'この版に戻す',exact:true}).click();await saved();assert.deepEqual(await readFields(),JSON.parse(version1));
    await panel.getByRole('button',{name:'コピー',exact:true}).click();await saved();assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),SEISAKU_OUTPUT_FIELDS.map(f=>JSON.parse(version1)[f]).join('\n\n'));
    const shared=page.waitForResponse(r=>r.request().method()==='POST'&&/\/artifacts\/[^/]+\/shares$/.test(new URL(r.url()).pathname));await panel.getByRole('button',{name:'園内に共有',exact:true}).click();value.snapshot=await (await shared).json();await saved();assert.equal(value.snapshot.content,version1);
    await panel.getByRole('textbox',{name:'タイトル',exact:true}).fill('共有後も元snapshotは固定');await page.waitForTimeout(900);await saved();assert.equal((await get('/shared-artifacts/'+value.snapshot.id)).content,version1);assert.equal((await get('/drafts/'+draft.id+'/versions')).items.length,1);assert.equal((await get('/ai-runs/'+runId)).result.content,original);
    note('continuous-input-recovery-edit-save-reload-restore-copy-share',{runId,draftId:draft.id,snapshotId:value.snapshot.id,versionText:version1});
    for(let n=2;n<=21;n++){await panel.getByRole('textbox',{name:'タイトル',exact:true}).fill('復旧後保存版'+n);await panel.getByRole('button',{name:'版を保存',exact:true}).click();await panel.getByText('保存版 '+n,{exact:false}).waitFor();await saved();}
    const versions=(await get('/drafts/'+draft.id+'/versions')).items;assert.deepEqual(versions.map(x=>x.version),Array.from({length:20},(_,i)=>21-i));
    value.finalDraft=await get('/drafts/'+draft.id);value.runId=runId;value.versionNumbers=versions.map(x=>x.version);value.original=original;note('twenty-versions-and-fixed-original',{versions:value.versionNumbers});
  }
  try{
    if(command==='query'){
      const protectedKeys=['feature','organizationId','runId','artifactId'];
      const displayQuery=search=>[...new URLSearchParams(search)].filter(([key])=>!protectedKeys.includes(key));
      const updateQuery=async(page,query)=>{
        const before=new URL(page.url());
        await page.evaluate(async query=>{const router=window.__reactRouterDataRouter;if(!router)throw new Error('React Router test entry is unavailable');const u=new URL(location.href);for(const key of new Set(u.searchParams.keys()))if(!['feature','organizationId','runId','artifactId'].includes(key))u.searchParams.delete(key);for(const [key,value]of new URLSearchParams(query))u.searchParams.append(key,value);await router.navigate(u.pathname+u.search,{flushSync:true});},query);
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        const after=new URL(page.url());for(const key of protectedKeys)assert.equal(after.searchParams.get(key),before.searchParams.get(key),key);assert.deepEqual(displayQuery(after.search),[...new URLSearchParams(query)]);return displayQuery(after.search);
      };
      for(const regen of [false,true])for(const timing of ['before-confirm','during-confirm'])await one(`query-${regen?'regeneration':'initial'}-${timing}`,async s=>{
        const {page,value,fillFields,input,saved,unknown,pending,double,get,note}=s;
        if(regen){await input();await page.locator('.seisaku-compose-generate').click();await saved();value.parentRunId=new URL(page.url()).searchParams.get('runId');await fillFields(seed);await page.waitForTimeout(900);await saved();}else{await fillFields(seed,true);await input();}
        await updateQuery(page,'display=small&remove=obsolete&tag=old-one&tag=old-two&untouched=%20keep%20');
        const start=value.requests.length;s.dropPosts(1);await page.locator('.seisaku-compose-generate').click();await unknown.waitFor();const storage=await pending();assert.equal(storage.length,1);assert.equal(storage[0][1],value.requests[start].key);
        const nextQuery='display=large&added=panel&tag=new-one&tag=new-two&untouched=%20keep%20';let expected;
        const held=s.holdNextAccepted();s.dropRunGet(1);
        try{if(timing==='before-confirm')expected=await updateQuery(page,nextQuery);assert.deepEqual(await pending(),storage);await double('受付状況を確認');const response=await Promise.race([held.ready,new Promise((_,reject)=>{setTimeout(()=>reject(new Error('real confirmation202 not observed')),45000).unref();})]);assert.equal(response.status,202);assert.equal(value.requests.length,start+2);if(timing==='during-confirm')expected=await updateQuery(page,nextQuery);}finally{held.release();}
        await page.getByRole('button',{name:'実行状況を再確認',exact:true}).waitFor();assert.equal(await page.getByRole('dialog').count(),0,'accepted navigation must not open leave dialog');assert.deepEqual(displayQuery(new URL(page.url()).search),expected);
        const accepted=value.requests.slice(start);assert.equal(accepted.length,2);assert.equal(new Set(accepted.map(x=>x.key)).size,1);assert.equal(new Set(accepted.map(x=>x.bodySha256)).size,1);assert.equal(new Set(accepted.map(x=>x.response.run_id)).size,1);assert.equal(accepted[0].response.parent_run_id??null,value.parentRunId??null);
        const runId=accepted[0].response.run_id;assert.equal(new URL(page.url()).searchParams.get('runId'),runId);const posts=value.requests.length,gets=value.gets.length;await page.getByRole('button',{name:'実行状況を再確認',exact:true}).click();await saved();assert.equal(value.requests.length,posts);assert.ok(value.gets.length>gets);assert.ok(value.gets.slice(gets).every(x=>x.path.endsWith('/'+runId)));assert.deepEqual(await s.readFields(),seed);assert.deepEqual(await pending(),[]);assert.deepEqual(displayQuery(new URL(page.url()).search),expected);
        const run=await get('/ai-runs/'+runId);assert.deepEqual(JSON.parse(run.result.content),SEISAKU_FIXTURES[0].draft);value.runId=runId;value.finalDraft=await get('/drafts/'+value.draftCreates.at(-1).response.id);assert.deepEqual(JSON.parse(value.finalDraft.text),seed);value.query={timing,expected,actual:displayQuery(new URL(page.url()).search),normalUIControlObserved:false,injection:'existing React Router navigate with flushSync, then two animation frames; no product query UI'};
        note('query-preserved-same-attempt-confirm-and-get-only',{runId,parentRunId:value.parentRunId??null,query:value.query,posts:2,getOnlyAdditionalPOST:0});
        if(!regen&&timing==='before-confirm')await lifecycle(s);else{await page.reload();await saved();assert.equal(await s.gardens.inputValue(),value.gardenId);assert.deepEqual(await s.readFields(),seed);assert.deepEqual(displayQuery(new URL(page.url()).search),expected);value.finalDraft=await get('/drafts/'+value.finalDraft.id);}
      });
    }else if(command==='recover'){
      for(const regen of [false,true])for(const losses of [1,2])await one(`${regen?'regeneration':'initial'}-loss-${losses}`,async s=>{const {page,value,fillFields,input,saved,unknown,pending,double,get,note}=s;
        if(regen){await input();await page.locator('.seisaku-compose-generate').click();await saved();value.parentRunId=new URL(page.url()).searchParams.get('runId');await fillFields(seed);await page.waitForTimeout(900);await saved();}else{await fillFields(seed,true);await input();}
        const start=value.requests.length;s.dropPosts(losses);await page.locator('.seisaku-compose-generate').click();await unknown.waitFor();const storage=await pending();assert.equal(storage.length,1);assert.equal(storage[0][1],value.requests[start].key);
        for(let n=1;n<losses;n++){await double('受付状況を確認');await page.waitForFunction(()=>[...document.querySelectorAll('button')].some(b=>b.textContent==='受付状況を確認'&&!b.disabled));assert.equal(value.requests.length,start+n+1);await unknown.waitFor();assert.deepEqual(await pending(),storage);}
        s.dropRunGet(1);await double('受付状況を確認');await page.getByRole('button',{name:'実行状況を再確認',exact:true}).waitFor();const accepted=value.requests.slice(start);assert.equal(accepted.length,losses+1);assert.equal(new Set(accepted.map(x=>x.key)).size,1);assert.equal(new Set(accepted.map(x=>x.bodySha256)).size,1);assert.equal(new Set(accepted.map(x=>x.response.run_id)).size,1);assert.equal(accepted[0].response.parent_run_id??null,value.parentRunId??null);
        const postCount=value.requests.length;await page.getByRole('button',{name:'実行状況を再確認',exact:true}).click();await saved();assert.equal(value.requests.length,postCount);assert.deepEqual(await s.readFields(),seed);assert.deepEqual(await pending(),[]);const runId=new URL(page.url()).searchParams.get('runId');assert.equal(runId,accepted[0].response.run_id);const run=await get('/ai-runs/'+runId);assert.deepEqual(JSON.parse(run.result.content),SEISAKU_FIXTURES[0].draft);value.runId=runId;value.finalDraft=await get('/drafts/'+value.draftCreates.at(-1).response.id);assert.deepEqual(JSON.parse(value.finalDraft.text),seed);
        note('same-key-body-confirm-and-get-only',{losses,runId,parentRunId:value.parentRunId??null,posts:accepted.length,getOnlyAdditionalPOST:0});if(!regen&&losses===1)await lifecycle(s);else{await page.reload();await saved();assert.deepEqual(await s.readFields(),seed);value.finalDraft=await get('/drafts/'+value.finalDraft.id);}
      });
      for(const regen of [false,true])await one(`${regen?'regeneration':'initial'}-reload-discard`,async s=>{const {page,value,input,saved,fillFields,unknown,pending,note}=s;if(regen){await input();await page.locator('.seisaku-compose-generate').click();await saved();value.parentRunId=new URL(page.url()).searchParams.get('runId');await fillFields(seed);await page.waitForTimeout(900);await saved();}else{await fillFields(seed,true);await input();}
        s.dropPosts(1);await page.locator('.seisaku-compose-generate').click();await unknown.waitFor();const before=value.requests.length,storage=await pending();await page.reload();await s.gardens.waitFor();if(await s.gardens.inputValue()!==value.gardenId)await s.gardens.selectOption(value.gardenId);await unknown.waitFor();assert.equal(await page.getByRole('button',{name:'受付状況を確認',exact:true}).count(),0);assert.deepEqual(await pending(),storage);
        await page.getByRole('button',{name:'受付不明を解除',exact:true}).click();const dialog=page.getByRole('dialog',{name:'受付不明を解除しますか？',exact:true});await dialog.waitFor();await dialog.getByText('前回の生成が受付済みだった場合、次の生成で重複して実行されることがあります。',{exact:false}).waitFor();await dialog.getByRole('button',{name:'解除せず戻る',exact:true}).click();assert.deepEqual(await pending(),storage);
        await page.evaluate(()=>{const original=Storage.prototype.removeItem;window.restoreRemove=()=>{Storage.prototype.removeItem=original;};Storage.prototype.removeItem=function(k){if(k.includes('text-pending'))throw new DOMException('local cleanup denial','SecurityError');return original.call(this,k);};});
        await page.getByRole('button',{name:'受付不明を解除',exact:true}).click();await dialog.getByRole('button',{name:'解除する',exact:true}).click();assert.deepEqual(await pending(),storage);assert.equal(value.requests.length,before);await page.evaluate(()=>window.restoreRemove());
        if(await dialog.isVisible())await dialog.getByRole('button',{name:'解除する',exact:true}).click();else{await page.getByRole('button',{name:'受付不明を解除',exact:true}).click();await dialog.getByRole('button',{name:'解除する',exact:true}).click();}
        await page.waitForFunction(()=>Object.keys(sessionStorage).filter(k=>k.includes('text-pending')).length===0);await page.waitForTimeout(300);assert.equal(value.requests.length,before);note('key-only-reload-explicit-discard',{cancelKeepsKey:true,cleanupFailureKeepsKey:true,noAutomaticPOST:true});
      });
    }else{
      await one('actual-quota-confirmation-retains-parent',async s=>{const {page,value,input,saved,fillFields,unknown,pending,double,get,note}=s;await input();await page.locator('.seisaku-compose-generate').click();await saved();value.parentRunId=new URL(page.url()).searchParams.get('runId');await fillFields(seed);await page.waitForTimeout(900);await saved();const draftId=value.draftCreates.at(-1).response.id;const beforeURL=page.url();
        s.dropBefore(1);await page.locator('.seisaku-compose-generate').click();await unknown.waitFor();assert.deepEqual(await s.readFields(),seed);await double('受付状況を確認');await page.getByRole('alert').filter({hasText:'利用枠を超えています。'}).waitFor();await saved();const rejected=value.requests.at(-1);assert.equal(rejected.status,429);assert.deepEqual(rejected.response,{code:'QUOTA_EXCEEDED',message:'利用枠を超えています。'});assert.equal(page.url(),beforeURL);assert.deepEqual(await s.readFields(),seed);assert.equal(value.requests[1].key,value.requests[2].key);assert.equal(value.requests[1].bodySha256,value.requests[2].bodySha256);assert.deepEqual(await pending(),[]);value.finalDraft=await get('/drafts/'+draftId);assert.deepEqual(JSON.parse(value.finalDraft.text),seed);assert.equal(value.draftCreates.length,1);const firstKey=rejected.key;const nextResponse=page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith('/regenerations'));await page.locator('.seisaku-compose-generate').click();assert.equal((await nextResponse).status(),429);await page.getByRole('alert').filter({hasText:'利用枠を超えています。'}).waitFor();assert.notEqual(value.requests.at(-1).key,firstKey);assert.equal(page.url(),beforeURL);assert.deepEqual(await s.readFields(),seed);await page.reload();await saved();assert.deepEqual(await s.readFields(),seed);note('actual-quota-429-keeps-original-run-draft-manual',{parentRunId:value.parentRunId,draftId});
      });
    }
    report.ok=report.cases.every(x=>x.ok);
  }catch(e){report.error=e.stack;process.exitCode=1;console.error(e.stack);}
  finally{await browser.close();await write('recovery-result.json',report);console.log(JSON.stringify({ok:report.ok,mode:command,head:report.sourceVersion.head,cases:report.cases.map(({name,ok,error})=>({name,ok,error}))}));}
}
assert.ok(['capture', 'require-confirm', 'verify-d1'].includes(command), 'capture|require-confirm <local URL> <absolute output> or verify-d1 <fixture log> <absolute output>');
assert.ok(directory?.startsWith('/'), 'output directory must be absolute');
const root = directory.replace(/\/$/u, '') + '/';
await mkdir(root, { recursive: true });
const reportPath = root + 'post-loss-result.json';
if (command === 'verify-d1') {
  const report = JSON.parse(await readFile(reportPath, 'utf8'));
  const entries = (await readFile(target, 'utf8')).split('\n').filter(line => line.startsWith('{')).map(line => JSON.parse(line));
  const evidence = entries.filter(item => item.browserD1Evidence).at(-1)?.browserD1Evidence;
  assert.ok(entries.some(item => item.fixtureStopped && item.disposed), 'same fixture must dump D1 and dispose normally');
  assert.ok(evidence, 'D1 evidence is required');
  assert.deepEqual(evidence.sourceVersion.head, report.head);
  assert.equal(evidence.sourceVersion.dirty, report.dirty);
  assert.equal(Object.keys(evidence.values).length, 10);
  const expectedRuns = report.cases.flatMap(value => value.requests);
  assert.equal(evidence.values.ai_runs.length, expectedRuns.length, 'use a dedicated fresh fixture');
  assert.equal(evidence.providerCalls, expectedRuns.length);
  const checked = [];
  for (const value of report.cases) {
    for (const request of value.requests) {
      const run = evidence.values.ai_runs.find(item => item.id === request.response.run_id);
      assert.ok(run); assert.equal(run.idempotency_key, request.key);
      assert.equal(run.organization_id, value.gardenId); assert.equal(run.feature_id, 'seisaku');
      assert.equal(run.status, 'succeeded');
      const quota = evidence.values.quota_reservations.find(item => item.run_id === run.id);
      assert.equal(quota?.consumed_user_credits, 1);
      if (request === value.requests.at(-1)) assert.equal(run.parent_run_id, value.parentRunId ?? null);
      checked.push({ runId: run.id, key: request.key, bodySha256: request.bodySha256, consumedSyntheticCredits: 1 });
    }
    assert.equal(value.reload.additionalRunPosts, 0);
  }
  const result = { diagnosticOnly: true, featureRecoveryPassed: false, checked, syntheticProviderCalls: evidence.providerCalls, disposed: true };
  await writeFile(root + 'd1-crosscheck.json', JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
  process.exit(0);
}
const parsed = new URL(target);
assert.equal(parsed.hostname, '127.0.0.1'); assert.equal(parsed.protocol, 'http:');
const origin = parsed.origin;
const confirmName = options.find(value => value.startsWith('--confirm-name='))?.slice(15) ?? '受付状況を確認';
const require=createRequire(import.meta.url);
const {chromium}=require('/Users/norihitohirano/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser=await chromium.launch({headless:true,executablePath:'/Users/norihitohirano/Library/Caches/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-mac-arm64/chrome-headless-shell'});
const result={diagnosticOnly:true,featureRecoveryPassed:false,dirty:execFileSync('git',['status','--porcelain'],{encoding:'utf8'}).trim()!=='',confirmName,head:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),cases:[]};
const labels={title:'タイトル',materials:'材料',preparation:'準備',steps:'手順',duration:'時間',aim:'ねらい',safety_notes:'安全注意',how_to_play:'遊び方',arrangement:'アレンジ'};
const fields={title:'  復旧まで保持する題  ',materials:'材料１\n材料２  ',preparation:'  ',steps:'手順１\n\n手順２  ',duration:'  20分  ',aim:'ねらい\n  続き',safety_notes:'  安全注意  ',how_to_play:'遊び方\n続き  ',arrangement:''};
const hash=s=>createHash('sha256').update(s).digest('hex');
try {
for(const regenerate of [false,true]) {
 const name=regenerate?'regeneration-post-response-loss':'initial-post-response-loss';
 const dir=root+name;await mkdir(dir,{recursive:true});
 const context=await browser.newContext({viewport:{width:1280,height:800},recordVideo:{dir,size:{width:1280,height:800}}});
 const page=await context.newPage();page.setDefaultTimeout(20000);
 const value={name,requests:[],preservedInput:fields};result.cases.push(value);
 let armed=false,lost=false;const failures=[];
 await context.route('**/*',async route=>{
  const request=route.request(),url=new URL(request.url());
  if(url.origin!==origin&&!['data:','blob:'].includes(url.protocol))return route.abort('blockedbyclient');
  if(url.origin!==origin||!url.pathname.startsWith('/api/'))return route.continue();
  try {
   const response=await route.fetch({timeout:30000,maxRedirects:0}),body=await response.body();
   const runPost=request.method()==='POST'&&/\/(?:ai-runs|regenerations)$/.test(url.pathname);
   if(runPost){const req={path:url.pathname,status:response.status(),key:request.headers()['idempotency-key'],body:request.postData(),bodySha256:hash(request.postData()??''),response:JSON.parse(body.toString())};value.requests.push(req);
    if(armed&&!lost){assert.equal(response.status(),202);lost=true;value.lostReceipt=req.response;await route.abort('failed');return;}}
   await route.fulfill({response,body});
  }catch(e){failures.push(String(e));await route.abort('failed').catch(()=>{});}
 });
 try {
 await page.goto(origin+'/login');await page.locator('#email').fill('owner@example.test');await page.locator('#password').fill('local-only-preview-password');
 const login=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/auth/sign-in/email');await page.getByRole('button',{name:'ログイン',exact:true}).click();assert.equal((await login).status(),200);
 await page.goto(origin+'/ai/seisaku');const gardens=page.getByLabel('利用する園を選択');await gardens.waitFor();const options=await gardens.locator('option').evaluateAll(items=>items.map(i=>i.value));await gardens.selectOption(options[1]);value.gardenId=options[1];
 const input=async()=>{for(const [id,text] of Object.entries({'source-materials':SEISAKU_FIXTURES[0].input.sourceMaterials,'target-age':SEISAKU_FIXTURES[0].input.targetAge,season:SEISAKU_FIXTURES[0].input.season}))await page.locator('#seisaku-'+id).fill(text);await page.getByRole('button',{name:'確認へ進む',exact:true}).click();await page.getByRole('button',{name:'確認して続ける',exact:true}).click();};
 const panel=page.getByRole('region',{name:'下書きの編集と保存',exact:true});
 if(regenerate){await input();await page.locator('.seisaku-compose-generate').click();await panel.getByText('下書きを保存しました。',{exact:true}).waitFor();value.parentRunId=new URL(page.url()).searchParams.get('runId');for(const field of SEISAKU_OUTPUT_FIELDS)await panel.getByRole('textbox',{name:labels[field],exact:true}).fill(fields[field]);await page.waitForTimeout(1200);await panel.getByText('下書きを保存しました。',{exact:true}).waitFor();}
 else {for(const field of SEISAKU_OUTPUT_FIELDS)await page.locator('#seisaku-'+field).fill(fields[field]);await input();}
 armed=true;const before=value.requests.length;await page.locator('.seisaku-compose-generate').click();
 const unknown=page.getByText('受付の結果を確認できません。重複を避けるため、もう一度生成する操作を止めています。',{exact:true});await unknown.waitFor();assert.equal(lost,true);assert.equal(value.requests.length,before+1);
 value.sameTab={url:page.url(),buttons:await page.getByRole('button').allTextContents(),editors:await panel.count(),manualTitle:await page.locator('#seisaku-title').count(),pending:await page.evaluate(()=>Object.entries(sessionStorage).filter(([k])=>k.includes('text-pending')))};
 assert.equal(value.sameTab.pending.length,1);await page.screenshot({path:dir+'/same-tab-unknown.png'});
 value.redAssertions={explicitConfirmAvailable:await page.getByRole('button',{name:confirmName,exact:true}).count()===1,explicitDiscardAvailable:value.sameTab.buttons.some(t=>/受付.*解除|受付.*破棄/.test(t)),reason:'通常画面の実DOMから復旧操作の有無を取得。存在だけでは復旧動作の合格にしない'};
 await page.reload();await gardens.waitFor();if(await gardens.inputValue()!==options[1])await gardens.selectOption(options[1]);await unknown.waitFor();await page.waitForTimeout(300);
 value.reload={buttons:await page.getByRole('button').allTextContents(),pending:await page.evaluate(()=>Object.entries(sessionStorage).filter(([k])=>k.includes('text-pending'))),additionalRunPosts:value.requests.length-before-1};assert.deepEqual(value.reload.pending,value.sameTab.pending);assert.equal(value.reload.additionalRunPosts,0);await page.screenshot({path:dir+'/reload-unknown.png'});value.observationPassed=true;assert.deepEqual(failures,[]);
 }catch(e){value.error=String(e);await page.screenshot({path:dir+'/failure.png'}).catch(()=>{});throw e;}
 finally {await context.close();value.video=await page.video().path();await writeFile(reportPath,JSON.stringify(result,null,2));}
}
result.observationPassed=true;
if(command==='require-confirm') for(const value of result.cases) assert.equal(value.redAssertions.explicitConfirmAvailable,true,value.name+': required explicit acceptance confirmation is missing');
}finally{await browser.close();await writeFile(reportPath,JSON.stringify(result,null,2));}
console.log(JSON.stringify({observationPassed:result.observationPassed,featureRecoveryPassed:false,cases:result.cases.map(v=>({name:v.name,runId:v.lostReceipt?.run_id,posts:v.requests.length,additionalRunPosts:v.reload?.additionalRunPosts,red:v.redAssertions}))}));
