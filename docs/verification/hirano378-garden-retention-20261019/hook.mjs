import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const { chromium } = await import(`${process.env.HOME}/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs`);
process.env.HIRANO378_PORT="6004";process.env.HIRANO378_HOOK_PROBE="1";
const label=process.argv[2]??"hook-01";assert.match(label,/^[a-z0-9-]+$/u);const out=`/private/tmp/hirano378-garden-retention-20261019/${label}`;await mkdir(out,{recursive:true});
const report={surface:"real React hook supplemental probe with real Session and HTTP; not ordinary SPA acceptance",cases:[]};let f,browser,context,page;
const root=fileURLToPath(new URL("../../../",import.meta.url));report.head=execFileSync("git",["rev-parse","HEAD"],{cwd:root,encoding:"utf8"}).trim();report.sourceHashes={};for(const path of ["apps/client/app/garden-hooks.ts","apps/client/app/garden-selection.ts","apps/client/app/offline-lifecycle.ts"]){report.sourceHashes[path]=createHash("sha256").update(await readFile(root+path)).digest("hex");}
const value=()=>page.evaluate(()=>window.gardenProbe.state);
const ready=()=>page.waitForFunction(()=>window.gardenProbe?.state.kind==="ready");
async function check(name,fn){const r={name};report.cases.push(r);try{r.value=await fn();r.status="pass";}catch(e){r.status="fail";r.error=e.stack;}console.log(JSON.stringify(r));}
try{
 f=await import("./fixture.mjs");await f.join(f.admin,f.gardenB,"さくら園B（合成）","admin");browser=await chromium.launch({channel:"chrome",headless:true});context=await browser.newContext({recordVideo:{dir:out}});page=await context.newPage();page.setDefaultTimeout(10000);
 await page.goto(f.origin+"/login");await page.locator("#email").fill(f.owner.email);await page.locator("#password").fill(f.password);await page.getByRole("button",{name:"ログイン",exact:true}).click();await page.getByRole("button",{name:"この端末からログアウト",exact:true}).waitFor();
 await page.goto(f.origin+"/_garden-probe/?userId="+f.owner.id);await ready();
 await check("G378-03: 同scope refresh/並び替え/失敗→retryは確認済memoryを優先",async()=>{
  await page.evaluate(id=>window.gardenProbe.choose(id),f.gardenB);await page.waitForFunction(id=>window.gardenProbe.state.selectedGardenId===id,f.gardenB);
  await page.evaluate(()=>sessionStorage.removeItem("minori.garden-selection.v1"));
  const orderBefore=(await value()).gardens.map(g=>g.id);const member=await f.database.prepare("SELECT created_at FROM member WHERE user_id=? AND organization_id=?").bind(f.owner.id,f.gardenB).first();let orderAfter;
  try{await f.database.prepare("UPDATE member SET created_at=? WHERE user_id=? AND organization_id=?").bind(member.created_at-10000,f.owner.id,f.gardenB).run();await page.evaluate(()=>window.gardenProbe.refresh());await ready();orderAfter=(await value()).gardens.map(g=>g.id);assert.notDeepEqual(orderAfter,orderBefore);assert.equal((await value()).selectedGardenId,f.gardenB);
  await page.route("**/api/v1/organizations",r=>r.fulfill({status:503,body:"unavailable"}),{times:1});await page.evaluate(()=>window.gardenProbe.refresh());await page.waitForFunction(()=>window.gardenProbe.state.kind==="failed");await page.evaluate(()=>window.gardenProbe.refresh());await ready();assert.equal((await value()).selectedGardenId,f.gardenB);return {state:await value(),orderBefore,orderAfter};}finally{await f.database.prepare("UPDATE member SET created_at=? WHERE user_id=? AND organization_id=?").bind(member.created_at,f.owner.id,f.gardenB).run();}
 });
 await check("G378-09: 同園/不正ID/旧choose callbackは保存しない",async()=>{
  const before=await page.evaluate(()=>sessionStorage.getItem("minori.garden-selection.v1"));
  await page.evaluate(id=>{window.oldChoose=window.gardenProbe.choose;window.gardenProbe.choose(id);window.gardenProbe.choose("outside");},f.gardenB);
  assert.equal(await page.evaluate(()=>sessionStorage.getItem("minori.garden-selection.v1")),before);
  await page.evaluate(id=>window.gardenProbe.choose(id),f.gardenA);await page.waitForFunction(id=>window.gardenProbe.state.selectedGardenId===id,f.gardenA);
  await page.evaluate(id=>window.oldChoose(id),f.gardenB);assert.equal((await value()).selectedGardenId,f.gardenA);return {before,after:await page.evaluate(()=>sessionStorage.getItem("minori.garden-selection.v1"))};
 });
 await check("G378-05/08: 同hookの本人変更renderから旧readyと旧callbackを遮断",async()=>{
  const response=await context.request.post(f.origin+"/api/auth/sign-in/email",{headers:{origin:f.origin},data:{email:f.admin.email,password:f.password}});assert.equal(response.status(),200);
  await page.evaluate(id=>{window.oldRefresh=window.gardenProbe.refresh;window.oldChoose=window.gardenProbe.choose;window.gardenProbe.setIdentity(id);},f.admin.id);
  await ready();const state=await value();assert.equal(state.selectedGardenId,f.gardenA);
  await page.evaluate(id=>{window.oldChoose(id);window.oldRefresh();},f.gardenB);assert.deepEqual(await value(),state);return state;
 });
 await check("G378-06: 同hookでB→現在所属0→再所属しても破棄済Bを復活させない",async()=>{
  await page.evaluate(id=>window.gardenProbe.choose(id),f.gardenB);await page.waitForFunction(id=>window.gardenProbe.state.selectedGardenId===id,f.gardenB);
  try{await f.database.prepare("UPDATE membership_states SET status='suspended' WHERE user_id=?").bind(f.admin.id).run();await page.evaluate(()=>window.gardenProbe.refresh());await page.waitForFunction(()=>window.gardenProbe.state.kind==="empty");assert.equal(await page.evaluate(()=>sessionStorage.getItem("minori.garden-selection.v1")),null);
  await f.database.prepare("UPDATE membership_states SET status='active' WHERE user_id=?").bind(f.admin.id).run();await page.evaluate(()=>window.gardenProbe.refresh());await ready();assert.equal((await value()).selectedGardenId,f.gardenA);return {afterRestoration:await value(),storage:await page.evaluate(()=>sessionStorage.getItem("minori.garden-selection.v1"))};}finally{await f.database.prepare("UPDATE membership_states SET status='active' WHERE user_id=?").bind(f.admin.id).run();}
 });
}catch(e){report.error=e.stack;}
finally{if(page)report.video=await page.video().path();if(context)await context.close();if(browser)await browser.close();if(f){await f.stop();report.audit=f.audit;}if(report.video)report.videoSha256=createHash("sha256").update(await readFile(report.video)).digest("hex");await writeFile(out+"/results.json",JSON.stringify(report,null,2));process.exitCode=report.error||report.cases.some(x=>x.status!=="pass")?1:0;console.log(JSON.stringify({path:out+"/results.json",error:report.error}));}
