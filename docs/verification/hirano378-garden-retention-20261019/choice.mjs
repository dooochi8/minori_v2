import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
const { chromium } = await import(`${process.env.HOME}/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs`);
process.env.HIRANO378_PORT="6005";process.env.HIRANO378_HOOK_PROBE="1";
const label=process.argv[2];assert.match(label,/^[a-z0-9-]+$/);
const out=`/private/tmp/hirano378-choice-contract-20261019/${label}`;await mkdir(out,{recursive:true});
const hash=b=>createHash("sha256").update(b).digest("hex");
const report={head:execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim(),surface:"actual useGardens + useDisplayedGardenChoice isolated probe; not normal consumer connection",startedAt:new Date().toISOString(),sourceHashes:{},cases:[],videos:[],http:[],pageErrors:[],external:[]};
for(const p of ["apps/client/app/garden-hooks.ts","apps/client/app/garden-selection.ts","apps/client/app/offline-lifecycle.ts"]){report.sourceHashes[p]=hash(await readFile(p));}
let f,browser,context,page;
const ready=()=>page.waitForFunction(()=>window.choiceProbe?.gardens.state.kind==="ready");
const snapshot=()=>page.evaluate(()=>({internal:window.choiceProbe.gardens.state,displayed:window.choiceProbe.displayed,location:window.choiceProbe.committedLocation,storage:window.storageRead(),writes:window.storageCalls.filter(c=>c.method==="set").length,url:location.href}));
async function fresh(){
  if(page)await page.close();
  page=await context.newPage();report.videos.push({path:await page.video().path()});page.setDefaultTimeout(10000);
  page.on("pageerror",e=>report.pageErrors.push(String(e)));
  await page.goto(f.origin+"/_garden-probe/?userId="+f.owner.id);await ready();
}
async function check(id,fn){if(process.argv[3]&&!id.includes(process.argv[3]))return;const row={id};report.cases.push(row);try{row.value=await fn();row.status="pass";}catch(e){row.status="fail";row.error=e.stack;}console.log(JSON.stringify(row));}
async function selectIdentity(user){const response=await context.request.post(f.origin+"/api/auth/sign-in/email",{headers:{origin:f.origin},data:{email:user.email,password:f.password}});assert.equal(response.status(),200);await page.evaluate(id=>window.choiceProbe.setIdentity(id),user.id);await ready();}
async function hold(){assert.equal(await page.evaluate(()=>{window.heldChoice=window.choiceProbe.prepare("audit378-garden-a");return window.heldChoice?.isCurrent();}),true);}
async function rejectHeld(){assert.deepEqual(await page.evaluate(()=>[window.heldChoice.isCurrent(),window.heldChoice.commit()]),[false,false]);}
try{
  f=await import("./choice-fixture.mjs");await f.join(f.admin,f.gardenB,"さくら園B（合成）","admin");report.before=await f.correlation();
  browser=await chromium.launch({channel:"chrome",headless:true});context=await browser.newContext({viewport:{width:640,height:900},recordVideo:{dir:out,size:{width:640,height:900}},serviceWorkers:"block"});
  await context.addCookies([{name:f.owner.cookie.split("=")[0],value:f.owner.cookie.split("=").slice(1).join("="),url:f.origin}]);
  await context.route("**/*",async route=>{if(new URL(route.request().url()).origin!==f.origin){report.external.push(route.request().url());return route.abort();}return route.continue();});
  await context.addInitScript(()=>{
    const storage=window.sessionStorage,get=Storage.prototype.getItem,set=Storage.prototype.setItem,remove=Storage.prototype.removeItem;
    window.storageCalls=[];window.storageDenied="";
    window.storageRead=()=>get.call(storage,"minori.garden-selection.v1");
    Object.defineProperty(window,"sessionStorage",{configurable:true,get(){if(window.storageDenied==="getter")throw new DOMException("getter denied","SecurityError");return storage;}});
    Storage.prototype.getItem=function(key){if(window.storageDenied==="get")throw new DOMException("get denied","SecurityError");return get.call(this,key);};
    Storage.prototype.setItem=function(key,value){if(key==="minori.garden-selection.v1")window.storageCalls.push({method:"set",key,value});if(window.storageDenied==="set")throw new DOMException("set denied","QuotaExceededError");return set.call(this,key,value);};
    Storage.prototype.removeItem=function(key){if(key==="minori.garden-selection.v1")window.storageCalls.push({method:"remove",key});if(window.storageDenied==="remove")throw new DOMException("remove denied","SecurityError");return remove.call(this,key);};
  });
  await context.route("**/api/v1/organizations",async route=>{const response=await route.fetch();const body=await response.json();report.http.push({status:response.status(),body,kind:"real HTTP"});await route.fulfill({response});});
  await check("GCH-01 prepare副作用0・表示B内部Aを直接観測・commit一度・所属反転reload",async()=>{
    await fresh();const before=await snapshot();assert.equal(before.internal.selectedGardenId,f.gardenA);assert.equal(before.displayed.selectedGardenId,f.gardenB);assert.equal(before.storage,null);
    await hold();assert.deepEqual(await snapshot(),before);
    assert.deepEqual(await page.evaluate(()=>[window.heldChoice.fromGardenId,window.heldChoice.toGardenId]),[f.gardenB,f.gardenA]);
    assert.deepEqual(await page.evaluate(()=>[window.heldChoice.commit(),window.heldChoice.commit(),window.heldChoice.isCurrent()]),[true,false,false]);await page.waitForFunction(()=>window.choiceProbe.gardens.state.selectedGardenId==="audit378-garden-a");
    const after=await snapshot();assert.deepEqual(JSON.parse(after.storage),{version:1,userId:f.owner.id,gardenId:f.gardenA});assert.equal(after.writes,1);assert.equal(after.url,before.url);
    const original=await f.database.prepare("SELECT created_at FROM member WHERE user_id=? AND organization_id=?").bind(f.owner.id,f.gardenB).first();
    try{await f.database.prepare("UPDATE member SET created_at=created_at-10000 WHERE user_id=? AND organization_id=?").bind(f.owner.id,f.gardenB).run();await page.reload();await ready();const reloaded=await snapshot();assert.deepEqual(reloaded.internal.gardens.map(g=>g.id),[f.gardenB,f.gardenA]);assert.equal(reloaded.internal.selectedGardenId,f.gardenA);return {before,after,reloaded};}
    finally{await f.database.prepare("UPDATE member SET created_at=? WHERE user_id=? AND organization_id=?").bind(original.created_at,f.owner.id,f.gardenB).run();}
  });
  await check("GCH-02 同表示・内部同園・無効boundedID・閲覧だけはwrite0",async()=>{
    await fresh();const before=await snapshot();const values=await page.evaluate(()=>{const p=window.choiceProbe;return [p.prepare("audit378-garden-b"),p.gardens.prepareChoice("audit378-garden-a","audit378-garden-a"),p.gardens.prepareChoice("audit378-garden-b","audit378-garden-b"),...["outside",""," "," a","x".repeat(129)].map(p.prepare),p.gardens.prepareChoice("outside","audit378-garden-a")];});assert.ok(values.every(v=>v===null));assert.deepEqual(await snapshot(),before);return before;
  });
  await check("GCH-03 location各要素・POP同URL・旧factory・layout前後",async()=>{
    const observations=[];
    for(const [field,value] of [["pathname","/ai/seisaku"],["search","?keep=378&tag=one&tag=two"],["hash","#other"],["key","second-entry"]]){
      await fresh();await hold();const before=await snapshot();await page.evaluate(([field,value])=>{window.oldFactory=window.choiceProbe.prepare;window.choiceProbe.setLocation({...window.choiceProbe.committedLocation,[field]:value});},[field,value]);
      await page.waitForFunction(([field,value])=>window.choiceProbe.committedLocation[field]===value,[field,value]);await rejectHeld();
      const effects=await page.evaluate(()=>({before:window.beforeLayout,after:window.afterLayout}));assert.equal(effects.before.created,false);assert.equal(effects.after.oldCurrent,false);assert.equal(await page.evaluate(()=>window.oldFactory("audit378-garden-a")),null);
      await page.evaluate(previous=>window.choiceProbe.setLocation(previous),before.location);await page.waitForFunction(previous=>JSON.stringify(window.choiceProbe.committedLocation)===JSON.stringify(previous),before.location);await rejectHeld();assert.equal((await snapshot()).writes,0);observations.push({field,before,after:await snapshot(),effects});
    }return observations;
  });
  await check("GCH-03 表示B→A→Bでも旧要求は復活しない",async()=>{
    await fresh();await hold();await page.evaluate(()=>window.choiceProbe.setDisplayedId("audit378-garden-a"));await page.waitForFunction(()=>window.choiceProbe.displayed.selectedGardenId==="audit378-garden-a");await rejectHeld();
    await page.evaluate(()=>window.choiceProbe.setDisplayedId("audit378-garden-b"));await page.waitForFunction(()=>window.choiceProbe.displayed.selectedGardenId==="audit378-garden-b");await rejectHeld();assert.equal((await snapshot()).writes,0);return snapshot();
  });
  await check("GCH-03 実ブラウザBackのPOPで元URLへ戻っても要求は復活しない",async()=>{
    await fresh();await page.evaluate(()=>{const original=window.choiceProbe.committedLocation;history.replaceState({key:original.key},"",original.pathname+original.search+original.hash);});
    await hold();const before=await snapshot();
    await page.evaluate(()=>{const next={...window.choiceProbe.committedLocation,key:"real-push",search:"?keep=378&tag=next"};history.pushState({key:next.key},"",next.pathname+next.search+next.hash);window.choiceProbe.setLocation(next);});
    await page.waitForFunction(()=>window.choiceProbe.committedLocation.key==="real-push");await rejectHeld();await page.goBack();
    await page.waitForFunction(()=>window.choiceProbe.committedLocation.key==="initial");await rejectHeld();const after=await snapshot();assert.deepEqual(after,before);return {before,after,actualBrowserBack:true};
  });
  await check("GCH-03 並行要求の一方commit後・新選択ABA後に古い要求は保存しない",async()=>{
    await fresh();const result=await page.evaluate(()=>{const p=window.choiceProbe;window.heldChoice=p.prepare("audit378-garden-a");const other=p.prepare("audit378-garden-a");return [window.heldChoice.commit(),other.isCurrent(),other.commit(),window.heldChoice.commit()];});assert.deepEqual(result,[true,false,false,false]);
    await page.waitForFunction(()=>window.choiceProbe.gardens.state.selectedGardenId==="audit378-garden-a");await page.evaluate(()=>window.choiceProbe.gardens.choose("audit378-garden-b"));await page.waitForFunction(()=>window.choiceProbe.gardens.state.selectedGardenId==="audit378-garden-b");await page.evaluate(()=>window.choiceProbe.gardens.choose("audit378-garden-a"));await page.waitForFunction(()=>window.choiceProbe.gardens.state.selectedGardenId==="audit378-garden-a");await rejectHeld();assert.equal((await snapshot()).writes,3);return {result,after:await snapshot()};
  });
  await check("GCH-03 unmount→再mountの旧要求と旧factoryを拒否",async()=>{
    await fresh();await hold();await page.evaluate(()=>{window.oldFactory=window.choiceProbe.prepare;window.mountProbe(false);});await page.getByText("unmounted",{exact:true}).waitFor();await rejectHeld();
    await page.evaluate(()=>window.mountProbe(true));await ready();await rejectHeld();assert.equal(await page.evaluate(()=>window.oldFactory("audit378-garden-a")),null);assert.equal((await snapshot()).writes,0);return snapshot();
  });
  await check("GCH-03 破棄された並行renderのlocationを公開しない",async()=>{
    await fresh();await hold();const before=await snapshot();await page.evaluate(()=>window.choiceProbe.suspendLocation({...window.choiceProbe.committedLocation,key:"aborted",hash:"#aborted"}));await page.waitForFunction(()=>window.renderScope.suspended);
    const pending=await page.evaluate(()=>({oldCurrent:window.heldChoice.isCurrent(),uncommitted:window.renderFactory("audit378-garden-a"),render:window.renderScope,committed:window.choiceProbe.committedLocation}));assert.equal(pending.oldCurrent,true);assert.equal(pending.uncommitted,null);assert.deepEqual(pending.committed,before.location);
    await page.evaluate(()=>window.choiceProbe.abortLocation());await page.waitForFunction(()=>!window.renderScope.suspended);assert.equal(await page.evaluate(()=>window.heldChoice.isCurrent()),true);assert.deepEqual(await snapshot(),before);assert.equal(await page.evaluate(()=>window.heldChoice.commit()),true);return {before,pending,after:await snapshot()};
  });
  await check("GCH-02/03 refresh record/loading/failed/empty/disabledは作成とcommitを拒否",async()=>{
    await fresh();await hold();assert.deepEqual(await page.evaluate(()=>{const p=window.choiceProbe;p.gardens.refresh();return [p.prepare("audit378-garden-a"),p.gardens.prepareChoice("audit378-garden-b","audit378-garden-a")];}),[null,null]);await rejectHeld();await ready();
    await hold();await page.route("**/api/v1/organizations",r=>r.fulfill({status:503,body:"explicit synthetic transport fault"}),{times:1});await page.evaluate(()=>window.choiceProbe.gardens.refresh());await page.waitForFunction(()=>window.choiceProbe.gardens.state.kind==="failed");await rejectHeld();assert.equal(await page.evaluate(()=>window.choiceProbe.prepare("audit378-garden-a")),null);
    await page.evaluate(()=>window.choiceProbe.gardens.refresh());await ready();await hold();
    try{await f.database.prepare("UPDATE membership_states SET status='suspended' WHERE user_id=?").bind(f.owner.id).run();await page.evaluate(()=>window.choiceProbe.gardens.refresh());await page.waitForFunction(()=>window.choiceProbe.gardens.state.kind==="empty");await rejectHeld();assert.equal(await page.evaluate(()=>window.choiceProbe.prepare("audit378-garden-a")),null);}
    finally{await f.database.prepare("UPDATE membership_states SET status='active' WHERE user_id=?").bind(f.owner.id).run();}
    await page.evaluate(()=>window.choiceProbe.gardens.refresh());await ready();await hold();await page.evaluate(()=>window.choiceProbe.setEnabled(false));await page.waitForFunction(()=>window.choiceProbe.gardens.state.kind==="unconnected");await rejectHeld();assert.equal(await page.evaluate(()=>window.choiceProbe.prepare("audit378-garden-a")),null);assert.equal((await snapshot()).writes,0);return snapshot();
  });
  await check("GCH-03 破棄された本人renderを現在の認証scopeとして公開しない",async()=>{
    await fresh();await hold();const before=await snapshot();const httpBefore=report.http.length;
    await page.evaluate(id=>window.choiceProbe.suspendIdentity(id),f.admin.id);await page.waitForFunction(()=>window.renderScope.suspended);
    const pending=await page.evaluate(()=>({oldCurrent:window.heldChoice.isCurrent(),newChoice:window.renderFactory("audit378-garden-a"),committed:window.choiceProbe.gardens.state}));
    assert.equal(pending.oldCurrent,true);assert.equal(pending.newChoice,null);assert.deepEqual(pending.committed,before.internal);
    await page.evaluate(()=>window.choiceProbe.abortIdentity());await page.waitForFunction(()=>!window.renderScope.suspended);assert.equal(report.http.length,httpBefore);assert.deepEqual(await snapshot(),before);assert.equal(await page.evaluate(()=>window.heldChoice.commit()),true);return {before,pending,after:await snapshot()};
  });
  await check("GCH-03 現在MembershipからBを削除した後は旧要求とB発要求を拒否",async()=>{
    await fresh();await hold();try{await f.database.prepare("UPDATE membership_states SET status='suspended' WHERE user_id=? AND organization_id=?").bind(f.owner.id,f.gardenB).run();await page.evaluate(()=>window.choiceProbe.gardens.refresh());await ready();await rejectHeld();assert.equal(await page.evaluate(()=>window.choiceProbe.prepare("audit378-garden-a")),null);assert.equal((await snapshot()).writes,0);return snapshot();}
    finally{await f.database.prepare("UPDATE membership_states SET status='active' WHERE user_id=?").bind(f.owner.id).run();}
  });
  await check("GCH-03 認証世代のclearで旧要求が失効しactivateでも復活しない",async()=>{
    await fresh();await hold();await page.evaluate(()=>window.choiceProbe.invalidate());await rejectHeld();await page.evaluate(()=>window.choiceProbe.activate());await rejectHeld();assert.equal((await snapshot()).writes,0);return snapshot();
  });
  await check("GCH-04 getter/get/set/remove拒否でも非throw・memory_onlyと物理保存を区別",async()=>{
    const observations=[];for(const mode of ["getter","get","set","remove"]){await fresh();await page.evaluate(mode=>{window.storageDenied=mode;},mode);await hold();assert.equal(await page.evaluate(()=>window.heldChoice.commit()),true);await page.waitForFunction(()=>window.choiceProbe.gardens.state.selectedGardenId==="audit378-garden-a");
      const after=await snapshot();if(["getter","set"].includes(mode))assert.equal(after.storage,null);else assert.deepEqual(JSON.parse(after.storage),{version:1,userId:f.owner.id,gardenId:f.gardenA});
      await page.evaluate(()=>window.choiceProbe.gardens.refresh());await ready();assert.equal((await snapshot()).internal.selectedGardenId,f.gardenA);observations.push({mode,after,refreshed:await snapshot()});}
    return observations;
  });
  await check("GCH-02 別本人の実GETをreadyとして採用しない",async()=>{
    await fresh();await hold();const signed=await context.request.post(f.origin+"/api/auth/sign-in/email",{headers:{origin:f.origin},data:{email:f.admin.email,password:f.password}});assert.equal(signed.status(),200);await page.evaluate(()=>window.choiceProbe.gardens.refresh());await page.waitForFunction(()=>window.choiceProbe.gardens.state.kind==="failed");await rejectHeld();assert.equal(await page.evaluate(()=>window.choiceProbe.prepare("audit378-garden-a")),null);assert.equal((await snapshot()).writes,0);await selectIdentity(f.admin);return snapshot();
  });
  for(const oldStatus of [200,401])await check(`GCH-02/03 旧実HTTP${oldStatus}を新本人ready後に配送しても旧要求を拒否`,async()=>{
    await selectIdentity(f.owner);await fresh();await hold();if(oldStatus===401)await f.expireUser(f.owner);
    let release,observed,finished;const held=new Promise(resolve=>{observed=resolve;});const gate=new Promise(resolve=>{release=resolve;});const delivered=new Promise(resolve=>{finished=resolve;});
    const handler=async route=>{const response=await route.fetch();const body=await response.body();report.http.push({kind:"delayed real HTTP",status:response.status(),body:JSON.parse(body)});observed(response.status());await gate;try{await route.fulfill({response,body});}catch(e){report.http.push({kind:"aborted delayed delivery",message:String(e)});}finally{finished();}};
    await page.route("**/api/v1/organizations",handler,{times:1});await page.evaluate(()=>window.choiceProbe.gardens.refresh());assert.equal(await held,oldStatus);await selectIdentity(f.admin);const current=await snapshot();release();await delivered;await page.unroute("**/api/v1/organizations",handler);await rejectHeld();assert.deepEqual(await snapshot(),current);assert.equal(current.writes,0);return {status:oldStatus,current};
  });
  await check("GCH-02 現在401と本人ABA後にも旧要求は復活しない",async()=>{
    await selectIdentity(f.owner);await fresh();await hold();await f.expireUser(f.owner);await page.evaluate(()=>window.choiceProbe.gardens.refresh());await page.waitForFunction(()=>window.choiceProbe.gardens.state.kind==="failed");await rejectHeld();assert.equal(await page.evaluate(()=>window.choiceProbe.prepare("audit378-garden-a")),null);await selectIdentity(f.admin);await rejectHeld();await selectIdentity(f.owner);await rejectHeld();assert.equal((await snapshot()).writes,0);return snapshot();
  });
  report.after=await f.correlation();assert.equal(report.before.instanceId,report.after.instanceId);assert.equal(report.after.aiRuns,0);assert.equal(report.after.mockCalls,0);assert.deepEqual(report.pageErrors,[]);assert.deepEqual(report.external,[]);
}catch(e){report.error=e.stack;console.error(e);}
finally{if(context)await context.close();if(browser)await browser.close();if(f){report.after??=await f.correlation();await f.stop();report.fixtureAudit=f.audit;}for(const v of report.videos)v.sha256=hash(await readFile(v.path));report.finishedAt=new Date().toISOString();await writeFile(out+"/results.json",JSON.stringify(report,null,2));console.log(JSON.stringify({path:out+"/results.json",counts:{pass:report.cases.filter(c=>c.status==="pass").length,fail:report.cases.filter(c=>c.status==="fail").length},error:report.error,stopped:report.fixtureAudit?.miniflareDisposed}));process.exitCode=report.error||report.cases.some(c=>c.status!=="pass")?1:0;}
