import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const { chromium } = await import(`${process.env.HOME}/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs`);
const root=fileURLToPath(new URL("../../../",import.meta.url));
const label=process.argv[2]??"boundary-01";assert.match(label,/^[a-z0-9-]+$/u);
const out=`/private/tmp/hirano378-garden-retention-20261019/${label}`;await mkdir(out,{recursive:true});
process.env.HIRANO378_TEXT_MOCK="1";
const report={startedAt:new Date().toISOString(),filter:process.env.HIRANO378_CASE_FILTER??null,head:execFileSync("git",["rev-parse","HEAD"],{cwd:root,encoding:"utf8"}).trim(),sourceHashes:{},cases:[],pageErrors:[],videos:[],exchanges:[],external:[]};
const hash=x=>createHash("sha256").update(x).digest("hex");
for(const path of ["apps/client/app/garden-hooks.ts","apps/client/app/garden-selection.ts","apps/client/app/offline-lifecycle.ts","docs/verification/hirano378-garden-retention-20261019/fixture.mjs","docs/verification/hirano378-garden-retention-20261019/boundary.mjs"]){report.sourceHashes[path]=hash(await readFile(root+path));}
let f,browser;const contexts=[];const KEY="minori.garden-selection.v1";
let page,context;
async function newPage(init,arg){
 const c=await browser.newContext({viewport:{width:375,height:900},permissions:["clipboard-read","clipboard-write"],recordVideo:{dir:out,size:{width:640,height:960}},serviceWorkers:"block"});contexts.push(c);
 await c.route("**/*",route=>{const u=new URL(route.request().url());if(u.origin===f.origin||["blob:","data:"].includes(u.protocol))return route.continue();report.external.push(u.origin);return route.abort();});
 if(init)await c.addInitScript(init,arg);
 const p=await c.newPage();p.setDefaultTimeout(12000);p.on("pageerror",e=>report.pageErrors.push(String(e)));return {page:p,context:c};
}
async function check(id,title,fn){if(process.env.HIRANO378_CASE_FILTER&&!new RegExp(process.env.HIRANO378_CASE_FILTER).test(id))return;const row={id,title,startedAt:new Date().toISOString()};report.cases.push(row);try{row.value=await fn();row.status="pass";}catch(e){row.status="fail";row.error=e.stack;await page?.screenshot({path:`${out}/failure-${report.cases.length}.png`,fullPage:true}).catch(()=>{});}finally{await page?.unroute("**/api/v1/organizations");}console.log(JSON.stringify({id,title,status:row.status,error:row.error}));}
async function login(p,user=f.owner){await p.goto(f.origin+"/login");const logout=p.getByRole("button",{name:"この端末からログアウト",exact:true});await p.locator("#email").or(logout).waitFor();if(await logout.count()){await logout.click();await p.locator("#email").waitFor();}await p.locator("#email").fill(user.email);await p.locator("#password").fill(f.password);await p.getByRole("button",{name:"ログイン",exact:true}).click();await logout.waitFor();}
const select=p=>p.getByLabel(/利用する園を選択/u);
const selected=p=>p.locator(".garden-panel__selected strong");
const home=p=>p.locator('.bottom-navigation a[href="/"]');
async function open(path="/"){await page.goto(f.origin+path);await selected(page).waitFor();}
const saved=p=>p.evaluate(key=>sessionStorage.getItem(key),KEY);
async function api(path,{actor=f.owner,garden=f.gardenB,method="GET",body,key,status=200}={}){
 const r=await f.call(path,{method,cookie:actor?.cookie,headers:{"x-minori-organization-id":garden,...(key?{"idempotency-key":key}:{})},...(body===undefined?{}:{body})});
 const text=await r.text();let value;try{value=JSON.parse(text);}catch{value=text;}
 report.exchanges.push({path,method,status:r.status,garden,actor:actor?.id??null,body:value});assert.equal(r.status,status,JSON.stringify(value));return value;
}
async function signInInDocument(user){const r=await context.request.post(f.origin+"/api/auth/sign-in/email",{headers:{origin:f.origin},data:{email:user.email,password:f.password}});assert.equal(r.status(),200);}
async function snapshot(){const result={};for(const table of ["ai_runs","ai_run_results","artifacts","drafts","artifact_versions","shared_artifacts","usage_ledger","quota_balances"]){const rows=(await f.database.prepare(`SELECT * FROM ${table} ORDER BY 1`).all()).results;result[table]={count:rows.length,sha256:hash(JSON.stringify(rows))};}result.mockCalls=f.audit.mockCalls;return result;}
try{
 f=await import("./fixture.mjs");await f.join(f.admin,f.gardenB,"さくら園B（合成）","admin");
 browser=await chromium.launch({channel:"chrome",headless:true});({page,context}=await newPage());await login(page);report.before=await f.correlation();
 await check("G378-02","通常SPA遷移・settings/usage/members/runs/imageとreload",async()=>{
  await open();await select(page).selectOption(f.gardenB);
  const paths=[];
  for(const name of ["mail","seisaku","nurie","illust","youroku"]){await page.locator(`.ai-app-card--${name} a`).click();await select(page).waitFor();assert.equal(await select(page).inputValue(),f.gardenB);paths.push(new URL(page.url()).pathname);await home(page).click();await selected(page).waitFor();assert.equal(await select(page).inputValue(),f.gardenB);}
  for(const path of ["/members","/runs","/settings"]){await page.locator(`.bottom-navigation a[href="${path}"]`).click();await page.getByRole("heading",{level:1}).waitFor();if(path!=="/settings"){await select(page).waitFor();assert.equal(await select(page).inputValue(),f.gardenB);}await page.reload();await page.getByRole("heading",{level:1}).waitFor();paths.push(path);await home(page).click();await select(page).waitFor();assert.equal(await select(page).inputValue(),f.gardenB);}
  await page.locator('.bottom-navigation a[href="/settings"]').click();await page.getByRole("link",{name:"利用状況を確認する",exact:true}).click();await select(page).waitFor();assert.equal(await select(page).inputValue(),f.gardenB);await page.reload();await select(page).waitFor();assert.equal(await select(page).inputValue(),f.gardenB);paths.push("/usage");
  await home(page).click();await page.getByRole("link",{name:"画像を準備する",exact:true}).click();await select(page).waitFor();assert.equal(await select(page).inputValue(),f.gardenB);paths.push("/image-prep");return {paths,storage:await saved(page)};
 });
 await check("G378-03","通信失敗→再試行・現在一覧並び替え後も明示B",async()=>{
  await open();await select(page).selectOption(f.gardenB);
  await page.route("**/api/v1/organizations",r=>r.abort("failed"));await page.reload();await page.locator(".garden-panel").getByText("園情報を取得できませんでした。時間をおいて再度お試しください。",{exact:true}).waitFor();assert.equal(await selected(page).count(),0);
  await page.unroute("**/api/v1/organizations");await page.getByRole("button",{name:"もう一度確認する",exact:true}).click();await select(page).waitFor();assert.equal(await select(page).inputValue(),f.gardenB);
  const orderBefore=await select(page).locator("option").evaluateAll(nodes=>nodes.map(node=>node.value));const member=await f.database.prepare("SELECT created_at FROM member WHERE user_id=? AND organization_id=?").bind(f.owner.id,f.gardenB).first();let orderAfter;
  try{await f.database.prepare("UPDATE member SET created_at=? WHERE user_id=? AND organization_id=?").bind(member.created_at-10000,f.owner.id,f.gardenB).run();await page.reload();await select(page).waitFor();orderAfter=await select(page).locator("option").evaluateAll(nodes=>nodes.map(node=>node.value));assert.notDeepEqual(orderAfter,orderBefore);assert.equal(await select(page).inputValue(),f.gardenB);}finally{await f.database.prepare("UPDATE member SET created_at=? WHERE user_id=? AND organization_id=?").bind(member.created_at,f.owner.id,f.gardenB).run();}return {afterRetry:f.gardenB,afterReorder:f.gardenB,orderBefore,orderAfter};
 });
 await check("G378-04","不正・別本人・非所属候補を画面で採用しない",async()=>{
  const observations=[];for(const raw of ["{",JSON.stringify({version:2,userId:f.owner.id,gardenId:f.gardenB}),"x".repeat(2049),JSON.stringify({version:1,userId:f.owner.id,gardenId:" outside "}),JSON.stringify({version:1,userId:f.owner.id,gardenId:"outside"}),JSON.stringify({version:1,userId:f.admin.id,gardenId:f.gardenB})]){
   await page.evaluate(({KEY,raw})=>sessionStorage.setItem(KEY,raw),{KEY,raw});await open();assert.equal(await select(page).inputValue(),f.gardenA);observations.push({raw:raw.slice(0,150),selected:await select(page).inputValue()});
  }return observations;
 });
 for(const [feature,input] of [["mail","#mail-original-email"],["seisaku","#seisaku-source-materials"],["youroku","#youroku-episode"],["nurie","#nurie-theme"],["illust","#illust-content"]]){
  await check("G378-09",`${feature}: dialog中止/Escape/確定・同園`,async()=>{
   await open(`/ai/${feature}?keep=378#scope`);await select(page).selectOption(f.gardenA);await page.locator(input).fill(`合成の入力 ${feature}`);const before=await saved(page);
   await select(page).selectOption(f.gardenB);const dialog=page.getByRole("dialog",{name:"入力内容を破棄しますか？",exact:true});await dialog.waitFor();assert.equal(await page.locator(":focus").innerText(),"編集を続ける");
   await page.keyboard.press("Escape");await dialog.waitFor({state:"hidden"});assert.equal(await page.locator(input).inputValue(),`合成の入力 ${feature}`);assert.equal(await saved(page),before);assert.equal(await select(page).inputValue(),f.gardenA);
   await select(page).selectOption(f.gardenB);await dialog.getByRole("button",{name:"編集を続ける",exact:true}).click();await dialog.waitFor({state:"hidden"});await page.waitForFunction(id=>document.querySelector(".garden-panel select")?.value===id,f.gardenA);assert.equal(await saved(page),before);
   await select(page).selectOption(f.gardenB);await dialog.getByRole("button",{name:"破棄して園を切り替える",exact:true}).click();await page.waitForFunction(id=>document.querySelector(".garden-panel select")?.value===id,f.gardenB);
   assert.equal(JSON.parse(await saved(page)).gardenId,f.gardenB);assert.equal(await page.locator(input).inputValue(),"");const after=await saved(page);await select(page).selectOption(f.gardenB);assert.equal(await dialog.count(),0);assert.equal(await saved(page),after);
   assert.equal(new URL(page.url()).searchParams.get("keep"),"378");return {before,after,inputClearedOnlyOnConfirm:true,hashAfter:new URL(page.url()).hash};
  });
  await check("G378-12",`${feature}: 園切替後のhash保持（既存consumer境界）`,async()=>{const actual=new URL(page.url()).hash;assert.equal(actual,"#scope");return {actual};});
 }
 await check("G378-10","dialog中Back/Forward・連続履歴で旧園選択を実行しない",async()=>{
  await open();await select(page).selectOption(f.gardenB);await page.locator(".ai-app-card--mail a").click();await page.locator("#mail-original-email").fill("履歴で残す合成本文");await select(page).selectOption(f.gardenA);
  const dialog=page.getByRole("dialog",{name:"入力内容を破棄しますか？",exact:true});await dialog.waitFor();await page.goBack();await dialog.waitFor();await page.keyboard.press("Escape");await dialog.waitFor({state:"hidden"});assert.equal(await page.locator("#mail-original-email").inputValue(),"履歴で残す合成本文");assert.equal(JSON.parse(await saved(page)).gardenId,f.gardenB);
  await home(page).click();await dialog.getByRole("button",{name:"破棄して移動",exact:true}).click();await page.waitForURL(url=>url.pathname==="/");await select(page).waitFor();await page.goBack();await page.waitForURL(url=>url.pathname==="/ai/mail");await page.locator("#mail-original-email").waitFor();await page.goForward();await page.waitForURL(url=>url.pathname==="/");await select(page).waitFor();assert.equal(await select(page).inputValue(),f.gardenB);return {garden:f.gardenB,staleSelectionApplied:false,finalUrl:page.url()};
 });
 await check("G378-06","退園/所属停止/園停止/削除/Role更新/所属0を再照合",async()=>{
  const rows=[];
  for(const [table,field,status,restore] of [["membership_states","organization_id","suspended","active"],["organization_states","organization_id","suspended","active"],["organization_states","organization_id","deleted","active"]]){
   await open();await select(page).selectOption(f.gardenB);await f.database.prepare(`UPDATE ${table} SET status=? WHERE ${field}=?`).bind(status,f.gardenB).run();await open();assert.equal(await selected(page).innerText(),"あおば園A（合成）");rows.push({table,status,selected:await selected(page).innerText()});await f.database.prepare(`UPDATE ${table} SET status=? WHERE ${field}=?`).bind(restore,f.gardenB).run();
  }
  await open();await select(page).selectOption(f.gardenB);await f.database.prepare("DELETE FROM member WHERE user_id=? AND organization_id=?").bind(f.owner.id,f.gardenB).run();await open();assert.equal(await selected(page).innerText(),"あおば園A（合成）");await f.join(f.owner,f.gardenB,"さくら園B（合成）","owner");rows.push({left:true});
  await open();await select(page).selectOption(f.gardenB);await f.database.prepare("UPDATE member SET role='member' WHERE user_id=? AND organization_id=?").bind(f.owner.id,f.gardenB).run();await open();assert.equal(await page.locator(".garden-panel__selected span").innerText(),"member");await api(`/api/v1/organizations/${f.gardenB}/management/members`,{status:403});await f.database.prepare("UPDATE member SET role='owner' WHERE user_id=? AND organization_id=?").bind(f.owner.id,f.gardenB).run();rows.push({role:"member",management:403});
  await f.database.prepare("UPDATE membership_states SET status='suspended' WHERE user_id=?").bind(f.owner.id).run();await page.reload();await page.getByText("現在所属している園はありません。招待を確認してください。",{exact:true}).waitFor();assert.equal(await selected(page).count(),0);await f.database.prepare("UPDATE membership_states SET status='active' WHERE user_id=?").bind(f.owner.id).run();return rows;
 });
 await check("G378-07","login画面hook未mountの実logout・初回実401で候補削除",async()=>{
  await open();await select(page).selectOption(f.gardenB);await page.goto(f.origin+"/login");await page.getByRole("button",{name:"この端末からログアウト",exact:true}).click();await page.locator("#email").waitFor();assert.equal(await saved(page),null);assert.equal((await page.locator("body").innerText()).includes(f.owner.name),false);
  await login(page);await open();await select(page).selectOption(f.gardenB);await f.expireUser(f.owner);await page.reload();await page.getByRole("heading",{name:"毎日のことばを、安心して育てる。",exact:true}).waitFor();assert.equal(await saved(page),null);assert.equal(await page.locator("#mail-original-email").count(),0);await login(page);return {logoutCache:null,initial401Cache:null};
 });
 for(const oldStatus of [200,401]){
  await check("G378-05/08",`旧実HTTP${oldStatus}を新本人B・新選択後に配送`,async()=>{
   await login(page);await open();await select(page).selectOption(f.gardenB);
   await page.evaluate(()=>{const original=window.fetch;window.__gardenHold={capture:null,release:null,next:true};window.fetch=async(input,init)=>{const path=new URL(typeof input==="string"?input:input.url,location.href).pathname;if(path!=="/api/v1/organizations"||!window.__gardenHold.next)return original(input,init);window.__gardenHold.next=false;const response=await original(input,{...init,signal:undefined});const bytes=await response.arrayBuffer();window.__gardenHold.capture={status:response.status,body:new TextDecoder().decode(bytes)};await new Promise(resolve=>window.__gardenHold.release=resolve);return new Response(bytes,{status:response.status,headers:response.headers});};});
   if(oldStatus===401)await context.route("**/api/v1/organizations",async route=>{await f.expireUser(f.owner);await route.continue();},{times:1});
   await page.locator('.bottom-navigation a[href="/runs"]').click();await page.waitForFunction(()=>window.__gardenHold.capture!==null);const capture=await page.evaluate(()=>window.__gardenHold.capture);assert.equal(capture.status,oldStatus);
   await signInInDocument(f.admin);await home(page).click();await page.waitForFunction(name=>document.querySelector(".app-user")?.textContent.includes(name),f.admin.name);await select(page).waitFor();assert.equal(await select(page).inputValue(),f.gardenA);await select(page).selectOption(f.gardenB);const before=await saved(page);assert.equal(JSON.parse(before).userId,f.admin.id);
   await page.evaluate(()=>window.__gardenHold.release());await page.waitForTimeout(100);assert.equal(await saved(page),before);assert.equal(await select(page).inputValue(),f.gardenB);assert.ok((await page.locator(".app-user").innerText()).includes(f.admin.name));
   await signInInDocument(f.owner);await page.locator('.bottom-navigation a[href="/runs"]').click();await page.waitForFunction(name=>document.querySelector(".app-user")?.textContent.includes(name),f.owner.name);await select(page).waitFor();assert.equal(await select(page).inputValue(),f.gardenA);return {actualHttp:capture.status,capturedUser:oldStatus===200?JSON.parse(capture.body).userId:null,currentUser:f.admin.id,storageBefore:before,oldDeliveryApplied:false,returnedAWithoutBCandidate:true};
  });
 }
 await check("G378-13","Storage getter/get/set/remove拒否で通常画面を落とさない",async()=>{
  const observations=[];for(const method of ["getter","getItem","setItem","removeItem"]){const pair=await newPage(({method})=>{if(method==="getter")Object.defineProperty(window,"sessionStorage",{get(){throw new DOMException("denied","SecurityError");}});else Storage.prototype[method]=()=>{throw new DOMException("denied","QuotaExceededError");};},{method});
   await login(pair.page);await pair.page.goto(f.origin+"/");await select(pair.page).waitFor();await select(pair.page).selectOption(f.gardenB);assert.equal(await select(pair.page).inputValue(),f.gardenB);await pair.page.goto(f.origin+"/login");await pair.page.getByRole("button",{name:"この端末からログアウト",exact:true}).click();await pair.page.locator("#email").waitFor();observations.push({method,whiteScreen:false,persistence:"not_claimed"});}
  return observations;
 });
 await check("G378-14/15","端末値は認可を迂回せず園切替だけのRun/credit追加0",async()=>{
  await login(page);await open();const before=await snapshot();await select(page).selectOption(f.gardenB);await select(page).selectOption(f.gardenA);await page.reload();await select(page).waitFor();
  await api(`/api/v1/organizations/${f.gardenB}/management/members`,{actor:f.member,status:403});await api(`/api/v1/organizations/${f.gardenB}/management/members`,{actor:null,status:401});await api(`/api/v1/organizations/${f.gardenB}/management/members`,{actor:f.outsider,status:403});
  const after=await snapshot();assert.deepEqual(after,before);return {before,after};
 });
 await check("G378-07/13","永続候補だけの新documentでlogout時だけgetItem拒否しても削除する",async()=>{
  const pair=await newPage(()=>{const native=Storage.prototype.getItem;window.__denyGardenRead=false;Storage.prototype.getItem=function(key){if(window.__denyGardenRead&&key==="minori.garden-selection.v1")throw new DOMException("temporary denial","SecurityError");return native.call(this,key);};});
  await login(pair.page);await pair.page.goto(f.origin+"/");await select(pair.page).waitFor();await select(pair.page).selectOption(f.gardenB);await pair.page.goto(f.origin+"/login");await pair.page.getByRole("button",{name:"この端末からログアウト",exact:true}).waitFor();assert.equal(JSON.parse(await saved(pair.page)).gardenId,f.gardenB);await pair.page.evaluate(()=>window.__denyGardenRead=true);await pair.page.getByRole("button",{name:"この端末からログアウト",exact:true}).click();await pair.page.locator("#email").waitFor();await pair.page.evaluate(()=>window.__denyGardenRead=false);assert.equal(await saved(pair.page),null);await login(pair.page);await pair.page.goto(f.origin+"/");await select(pair.page).waitFor();assert.equal(await select(pair.page).inputValue(),f.gardenA);return {physicalCandidateRemoved:true,reloginSelected:f.gardenA};
 });
 for(const method of ["getter","getItem"]){await check("G378-07/13",`adapter未activateの初回実401と一時${method}拒否後の同document再login`,async()=>{
  const pair=await newPage();await login(pair.page);await pair.page.goto(f.origin+"/");await select(pair.page).waitFor();await select(pair.page).selectOption(f.gardenB);await f.expireUser(f.owner);
  await pair.page.addInitScript(({method})=>{window.__denyGardenRead=location.pathname==="/login";const backing=window.sessionStorage;if(method==="getter")Object.defineProperty(window,"sessionStorage",{get(){if(window.__denyGardenRead)throw new DOMException("temporary denial","SecurityError");return backing;}});else{const native=Storage.prototype.getItem;Storage.prototype.getItem=function(key){if(window.__denyGardenRead&&key==="minori.garden-selection.v1")throw new DOMException("temporary denial","SecurityError");return native.call(this,key);};}},{method});
  await pair.page.goto(f.origin+"/login");await pair.page.locator("#email").waitFor();await pair.page.evaluate(()=>window.__denyGardenRead=false);const beforeRelogin=await saved(pair.page);assert.equal(JSON.parse(beforeRelogin).gardenId,f.gardenB);
  await pair.page.locator("#email").fill(f.owner.email);await pair.page.locator("#password").fill(f.password);await pair.page.getByRole("button",{name:"ログイン",exact:true}).click();await pair.page.getByRole("button",{name:"この端末からログアウト",exact:true}).waitFor();assert.equal(await saved(pair.page),null);
  await pair.page.locator("a.brand").click();await select(pair.page).waitFor();assert.equal(await select(pair.page).inputValue(),f.gardenA);return {method,initialSession401:true,physicalCandidateBeforeRelogin:beforeRelogin,physicalCandidateAfterRelogin:null,reloadSelected:f.gardenA};
 });}
 await check("G378-07/13","remove拒否中の同document A logout→B login/logout→A loginを通常認証画面で実行",async()=>{
  const pair=await newPage(()=>{Storage.prototype.removeItem=()=>{throw new DOMException("remove denied","SecurityError");};});
  await login(pair.page);await pair.page.goto(f.origin+"/");await select(pair.page).waitFor();await select(pair.page).selectOption(f.gardenB);await pair.page.goto(f.origin+"/login");
  const documentToken=await pair.page.evaluate(()=>window.__documentToken=crypto.randomUUID());
  const logout=pair.page.getByRole("button",{name:"この端末からログアウト",exact:true});
  await logout.click();await pair.page.locator("#email").waitFor();const retained=await saved(pair.page);assert.equal(JSON.parse(retained).gardenId,f.gardenB);
  for(const user of [f.admin,f.owner]){
   await pair.page.locator("#email").fill(user.email);await pair.page.locator("#password").fill(f.password);await pair.page.getByRole("button",{name:"ログイン",exact:true}).click();await logout.waitFor();
   assert.equal(await pair.page.evaluate(()=>window.__documentToken),documentToken);
   if(user===f.admin){await logout.click();await pair.page.locator("#email").waitFor();}
  }
  assert.equal(await saved(pair.page),retained);assert.ok((await pair.page.locator(".session-email").innerText()).includes(f.owner.email));
  return {sameDocument:true,physicalCandidateRetained:true,currentAuthenticatedUser:f.owner.id,logicalCandidateNotInspected:"login has no garden hook; adapter/lifecycle tests inspect the same-document invalidation, not a new-document navigation"};
 });
 await check("G378-02/13","無効候補のremove拒否後も新しいmemory_only Bを通常SPA移動で維持する",async()=>{
  const pair=await newPage(()=>{window.__denyGardenMutation=sessionStorage.getItem("minori.garden-selection.v1")?.includes('"gardenId":"removed-garden"')??false;for(const method of ["setItem","removeItem"]){const native=Storage.prototype[method];Storage.prototype[method]=function(key,...args){if(window.__denyGardenMutation&&key==="minori.garden-selection.v1")throw new DOMException("mutation denied","SecurityError");return native.call(this,key,...args);};}});
  await login(pair.page);await pair.page.goto(f.origin+"/");await select(pair.page).waitFor();await pair.page.evaluate(({KEY,userId})=>sessionStorage.setItem(KEY,JSON.stringify({version:1,userId,gardenId:"removed-garden"})),{KEY,userId:f.owner.id});
  await pair.page.reload();await select(pair.page).waitFor();assert.equal(await select(pair.page).inputValue(),f.gardenA);const retained=await saved(pair.page);assert.equal(JSON.parse(retained).gardenId,"removed-garden");
  await select(pair.page).selectOption(f.gardenB);const documentToken=await pair.page.evaluate(()=>window.__documentToken=crypto.randomUUID());
  await pair.page.locator('.bottom-navigation a[href="/runs"]').click();await select(pair.page).waitFor();assert.equal(await select(pair.page).inputValue(),f.gardenB);await home(pair.page).click();await select(pair.page).waitFor();assert.equal(await select(pair.page).inputValue(),f.gardenB);assert.equal(await saved(pair.page),retained);assert.equal(await pair.page.evaluate(()=>window.__documentToken),documentToken);
  return {sameDocument:true,physicalCandidate:"removed-garden",memoryOnlyGarden:f.gardenB,afterRunsAndHome:f.gardenB};
 });
 report.after=await f.correlation();
}catch(e){report.error=e.stack;}
finally{
 for(const c of contexts){for(const p of c.pages()){const v=p.video();if(v)report.videos.push({path:await v.path()});}await c.close().catch(()=>{});}
 if(browser)await browser.close();if(f){await f.stop();report.fixtureAudit=f.audit;}
 for(const video of report.videos)video.sha256=hash(await readFile(video.path));report.finishedAt=new Date().toISOString();await writeFile(out+"/results.json",JSON.stringify(report,null,2));
 console.log(JSON.stringify({path:out+"/results.json",cases:report.cases.map(({id,title,status,error})=>({id,title,status,error})),error:report.error}));process.exitCode=report.error||report.cases.some(x=>x.status!=="pass")?1:0;
}
