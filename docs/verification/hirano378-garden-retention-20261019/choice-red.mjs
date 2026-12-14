import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {execFileSync} from "node:child_process";
const { chromium } = await import(`${process.env.HOME}/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs`);
process.env.HIRANO378_PORT="6005";process.env.HIRANO378_HOOK_PROBE="1";
const label=process.argv[2]??"red";assert.match(label,/^[a-z0-9-]+$/);const out=`/private/tmp/hirano378-choice-contract-20261019/${label}`;await mkdir(out,{recursive:true});
const report={head:execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim(),surface:"isolated actual React hook; not consumer completion",cases:[]};
report.sourceHashes={};for(const path of ["apps/client/app/garden-hooks.ts","apps/client/app/garden-selection.ts","apps/client/app/offline-lifecycle.ts"]){report.sourceHashes[path]=createHash("sha256").update(await readFile(path)).digest("hex");}
let f,browser,context,page;
try {
  f=await import("./choice-fixture.mjs");report.before=await f.correlation();
  browser=await chromium.launch({channel:"chrome",headless:true});context=await browser.newContext({recordVideo:{dir:out}});page=await context.newPage();
  await context.addCookies([{name:f.owner.cookie.split("=")[0],value:f.owner.cookie.split("=").slice(1).join("="),url:f.origin}]);
  await page.goto(f.origin+"/_garden-probe/?userId="+f.owner.id);
  await page.waitForFunction(()=>window.choiceProbe?.gardens.state.kind==="ready");
  report.internal=await page.evaluate(()=>window.choiceProbe.gardens.state);
  report.displayed=await page.evaluate(()=>window.choiceProbe.displayed);
  report.storageBefore=await page.evaluate(()=>sessionStorage.getItem("minori.garden-selection.v1"));
  assert.equal(report.internal.selectedGardenId,f.gardenA);assert.equal(report.displayed.selectedGardenId,f.gardenB);assert.equal(report.storageBefore,null);
  report.negatives=await page.evaluate(()=>{const p=window.choiceProbe;window.heldChoice=p.prepare("audit378-garden-a");return {sameDisplayed:p.prepare("audit378-garden-b"),sameInternal:p.gardens.prepareChoice("audit378-garden-a","audit378-garden-a"),invalid:p.prepare("outside"),prepared:window.heldChoice?.isCurrent(),storage:sessionStorage.getItem("minori.garden-selection.v1")};});
  assert.deepEqual(report.negatives,{sameDisplayed:null,sameInternal:null,invalid:null,prepared:true,storage:null});
  await page.getByRole("button",{name:"表示BからAを明示確定",exact:true}).click();
  report.storageAfter=await page.evaluate(()=>sessionStorage.getItem("minori.garden-selection.v1"));
  assert.equal(report.storageAfter,JSON.stringify({version:1,userId:f.owner.id,gardenId:f.gardenA}));
  assert.deepEqual(await page.evaluate(()=>[window.lastCommit,window.heldChoice.isCurrent(),window.heldChoice.commit()]),[true,false,false]);
  await f.database.prepare("UPDATE member SET created_at=created_at-10000 WHERE user_id=? AND organization_id=?").bind(f.owner.id,f.gardenB).run();
  await page.reload();await page.waitForFunction(()=>window.choiceProbe?.gardens.state.kind==="ready");
  report.reloaded=await page.evaluate(()=>window.choiceProbe.gardens.state);
  assert.deepEqual(report.reloaded.gardens.map(g=>g.id),[f.gardenB,f.gardenA]);assert.equal(report.reloaded.selectedGardenId,f.gardenA);
}catch(error){report.error=error.stack;console.error(error);}
finally{if(page)report.video=await page.video().path();if(context)await context.close();if(browser)await browser.close();if(f){report.after=await f.correlation();await f.stop();report.fixtureAudit=f.audit;}if(report.video)report.videoSha256=createHash("sha256").update(await readFile(report.video)).digest("hex");await writeFile(out+"/results.json",JSON.stringify(report,null,2));process.exitCode=report.error?1:0;console.log(JSON.stringify(report));}
