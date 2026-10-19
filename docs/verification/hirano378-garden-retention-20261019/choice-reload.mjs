import assert from "node:assert/strict";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const label=process.argv[2]; assert.match(label,/^[a-z0-9-]+$/u);
const out=`/private/tmp/hirano378-choice-contract-20261019/${label}`;
await mkdir(out,{recursive:true});
const {chromium}=await import("/Users/norihitohirano/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs");
const report={label,head:execFileSync("git",["rev-parse","HEAD"],{cwd:root,encoding:"utf8"}).trim(),startedAt:new Date().toISOString(),cases:[],pageErrors:[],external:[]};
report.sourceHashes={};for(const path of ["apps/client/app/garden-hooks.ts","apps/client/app/garden-selection.ts","apps/client/app/offline-lifecycle.ts"]){report.sourceHashes[path]=createHash("sha256").update(await readFile(root+path)).digest("hex");}
let f,browser,context;
try {
 f=await import("./choice-fixture.mjs");
 report.before=await f.correlation();
 browser=await chromium.launch({channel:"chrome",headless:true});
 context=await browser.newContext({viewport:{width:375,height:900},recordVideo:{dir:out,size:{width:640,height:960}},serviceWorkers:"block"});
 await context.route("**/*",route=>{if(new URL(route.request().url()).origin===f.origin)return route.continue();report.external.push(route.request().url());return route.abort();});
 const page=await context.newPage();page.on("pageerror",e=>report.pageErrors.push(String(e)));
 page.setDefaultTimeout(10000);
 await page.goto(f.origin+"/login");
 await page.locator("#email").fill(f.owner.email);await page.locator("#password").fill(f.password);
 await page.getByRole("button",{name:"ログイン",exact:true}).click();
 await page.getByRole("button",{name:"この端末からログアウト",exact:true}).waitFor();
 report.session=await page.evaluate(async()=>{const r=await fetch("/api/auth/get-session");return {status:r.status,body:await r.json()};});
 assert.equal(report.session.body.user.id,f.owner.id);
 for(const path of ["/","/ai/mail","/ai/seisaku","/ai/nurie","/ai/illust","/ai/youroku","/image-prep"]){
  const row={path}; report.cases.push(row);
  try{
   await page.goto(f.origin+path);const select=page.getByLabel(/利用する園を選択/u);await select.waitFor();
   await select.selectOption(f.gardenA);await select.selectOption(f.gardenB);
   row.before=await select.inputValue();assert.equal(row.before,f.gardenB);
   row.storage=await page.evaluate(()=>({...sessionStorage}));
   await page.reload();await select.waitFor();row.after=await select.inputValue();assert.equal(row.after,f.gardenB);
   row.status="pass";
  }catch(e){row.status="fail";row.error=String(e);}
 }
 report.after=await f.correlation();assert.equal(report.before.instanceId,report.after.instanceId);assert.equal(report.after.aiRuns,0);
 report.video=await page.video().path();
}catch(e){report.error=String(e);}
finally{
 if(context)await context.close();if(browser)await browser.close();
 if(f){await f.stop();report.fixtureAudit=f.audit;}
 if(report.video)report.videoSha256=createHash("sha256").update(await readFile(report.video)).digest("hex");
 report.finishedAt=new Date().toISOString();
 await writeFile(out+"/results.json",JSON.stringify(report,null,2));
 console.log(JSON.stringify(report,null,2));
 process.exitCode=report.error||report.cases.some(x=>x.status!=="pass")?1:0;
}

