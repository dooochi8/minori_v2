import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { SEISAKU_FIXTURES, YOUROKU_FIXTURES, TEXT_FIELDS } from "../../../packages/contracts/dist/index.js";
const { chromium } = await import(`${process.env.HOME}/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/index.mjs`);
process.env.HIRANO378_PORT="6004";process.env.HIRANO378_TEXT_MOCK="1";
const root=fileURLToPath(new URL("../../../",import.meta.url));
const label=process.argv[2]??"flows-01";assert.match(label,/^[a-z0-9-]+$/u);
const out=`/private/tmp/hirano378-garden-retention-20261019/${label}`;await mkdir(out,{recursive:true});
const hash=x=>createHash("sha256").update(x).digest("hex");
const report={startedAt:new Date().toISOString(),head:execFileSync("git",["rev-parse","HEAD"],{cwd:root,encoding:"utf8"}).trim(),surface:"three ordinary built SPA screens, real Session, disposable D1/R2, server-owned synthetic Mock only",cases:[],http:[],pageErrors:[],sourceHashes:{}};
for(const p of ["apps/client/app/garden-hooks.ts","apps/client/app/garden-selection.ts","apps/client/app/offline-lifecycle.ts"]){report.sourceHashes[p]=hash(await readFile(root+p));}
let f,browser,context,page;const KEY="minori.garden-selection.v1";const select=()=>page.getByLabel(/利用する園を選択/u);const editor=()=>page.getByRole("region",{name:"下書きの編集と保存",exact:true});
async function check(name,fn){const row={name};report.cases.push(row);try{row.value=await fn();row.status="pass";}catch(e){row.status="fail";row.error=e.stack;await page.screenshot({path:`${out}/failure-${report.cases.length}.png`,fullPage:true}).catch(()=>{});}console.log(JSON.stringify({name,status:row.status,error:row.error}));}
async function api(path,garden=f.gardenB,status=200){const r=await context.request.get(f.origin+path,{headers:{origin:f.origin,"x-minori-organization-id":garden}});const body=await r.json();report.http.push({path,garden,status:r.status(),body});assert.equal(r.status(),status);return body;}
async function snapshot(){const data={};for(const table of ["ai_runs","ai_run_results","artifacts","drafts","artifact_versions","shared_artifacts","quota_balances","usage_ledger"]){const rows=(await f.database.prepare(`SELECT * FROM ${table} ORDER BY 1`).all()).results;data[table]={count:rows.length,sha256:hash(JSON.stringify(rows))};}data.mockCalls=f.audit.mockCalls;return data;}
try{
 f=await import("./fixture.mjs");browser=await chromium.launch({channel:"chrome",headless:true});context=await browser.newContext({viewport:{width:1280,height:900},permissions:["clipboard-read","clipboard-write"],recordVideo:{dir:out,size:{width:1280,height:900}},serviceWorkers:"block"});
 await context.route("**/*",r=>new URL(r.request().url()).origin===f.origin?r.continue():r.abort());page=await context.newPage();page.setDefaultTimeout(18000);page.on("pageerror",e=>report.pageErrors.push(String(e)));
 const posts=[];page.on("request",r=>{if(r.method()==="POST"&&new URL(r.url()).pathname.startsWith("/api/v1/"))posts.push({path:new URL(r.url()).pathname,body:r.postDataJSON(),key:r.headers()["idempotency-key"]});});
 await page.goto(f.origin+"/login");await page.locator("#email").fill(f.owner.email);await page.locator("#password").fill(f.password);await page.getByRole("button",{name:"ログイン",exact:true}).click();await page.getByRole("button",{name:"この端末からログアウト",exact:true}).waitFor();
 report.before=await f.correlation();const completed=[];
 for(const feature of ["mail","seisaku","youroku"]){await check(`${feature}: input→confirm→Mock→edit→save→reload→copy/share`,async()=>{
  await page.goto(`${f.origin}/ai/${feature}?keep=378#flow`);await select().waitFor();await select().selectOption(f.gardenA);await select().selectOption(f.gardenB);
  if(feature==="mail"){await page.locator("#mail-original-email").fill("園庭開放は中止です。振替日は未定です。");await page.locator("#mail-reply-points").fill("了解した。振替日が決まってから案内する。");await page.locator("#mail-tone").selectOption("ビジネス（敬語）");await page.locator("#mail-language").selectOption("日本語");}
  if(feature==="seisaku"){const i=SEISAKU_FIXTURES[0].input;await page.locator("#seisaku-source-materials").fill(i.sourceMaterials);await page.locator("#seisaku-target-age").fill(i.targetAge);await page.locator("#seisaku-season").fill(i.season);}
  if(feature==="youroku"){const i=YOUROKU_FIXTURES[0].input;await page.locator("#youroku-grade").selectOption(i.grade);await page.locator("#youroku-episode").fill(i.episode);await page.locator("#youroku-prior-record").fill(i.priorRecord??"");}
  await page.getByRole("button",{name:"確認へ進む",exact:true}).click();await page.getByRole("button",{name:"確認して続ける",exact:true}).click();
  const generatedPosts=()=>posts.filter(x=>/\/(ai-runs|regenerations)$/u.test(x.path));const count=generatedPosts().length;
  const creation=page.waitForResponse(r=>r.request().method()==="POST"&&/\/artifacts\/[^/]+\/drafts$/u.test(new URL(r.url()).pathname)).then(async r=>({status:r.status(),body:await r.json()}));
  await page.getByRole("button",{name:feature==="mail"?"返信文面を生成":feature==="seisaku"?"製作レシピを生成":"指導要録を生成",exact:true}).click();
  const opened=await creation;assert.equal(opened.status,201);const draftId=opened.body.id;
  await editor().getByRole("textbox").first().waitFor();await editor().getByText("下書きを保存しました。",{exact:true}).waitFor();
  const runId=new URL(page.url()).searchParams.get("runId");assert.ok(runId);assert.equal(new URL(page.url()).searchParams.get("organizationId"),f.gardenB);
  const original=await api(`/api/v1/ai-runs/${runId}`);const edited=[];const fields=editor().getByRole("textbox");const size=await fields.count();for(let i=0;i<size;i++){const text=i===size-1?"":`${feature}先生の編集 ${i}\n二行目`;await fields.nth(i).fill(text);edited.push(text);}
  await editor().getByText("下書きを保存しました。",{exact:true}).waitFor();await editor().getByRole("button",{name:"版を保存",exact:true}).click();await editor().getByText("保存版 1",{exact:false}).waitFor();
  const saved=await api(`/api/v1/drafts/${draftId}`);const versions=await api(`/api/v1/drafts/${draftId}/versions`);assert.equal(versions.items.length,1);assert.equal(versions.items[0].text,saved.text);
  const url=page.url();await page.reload();await editor().getByRole("textbox").first().waitFor();assert.equal(await select().inputValue(),f.gardenB);assert.equal(new URL(page.url()).searchParams.get("runId"),runId);for(let i=0;i<size;i++)assert.equal(await fields.nth(i).inputValue(),edited[i]);assert.equal(generatedPosts().length,count+1);
  const expectedCopy=TEXT_FIELDS[feature].map(key=>JSON.parse(saved.text)[key]).join("\n\n");await page.evaluate(()=>{const native=navigator.clipboard.writeText.bind(navigator.clipboard);window.__copyReceipt=null;navigator.clipboard.writeText=async text=>{window.__copyReceipt={text,status:"pending"};try{await native(text);window.__copyReceipt.status="fulfilled";}catch(error){window.__copyReceipt.status="rejected";throw error;}};});await editor().getByRole("button",{name:"コピー",exact:true}).click();await page.waitForFunction(()=>window.__copyReceipt?.status==="fulfilled");const receipt=await page.evaluate(()=>window.__copyReceipt);assert.equal(receipt.text,expectedCopy);const copied=receipt.text;const clipboardReadback=await page.evaluate(()=>navigator.clipboard.readText());
  await editor().getByRole("button",{name:"園内に共有",exact:true}).click();const shared=editor().getByRole("region",{name:"共有snapshot",exact:true});await shared.waitFor();const snapshotId=(await shared.getByText(/^共有ID /u).innerText()).slice("共有ID ".length);const snap=await api(`/api/v1/shared-artifacts/${snapshotId}`);assert.equal(snap.content,saved.text);
  assert.equal((await api(`/api/v1/ai-runs/${runId}`)).result.content,original.result.content);
  const item={feature,runId,draftId,snapshotId,url,originalSha:hash(original.result.content),savedSha:hash(saved.text),edited,copySha:hash(copied),copyReceipt:receipt,clipboardReadback,clipboardReadbackMatches:clipboardReadback===copied,versionCount:versions.items.length};completed.push(item);return item;
 });}
 await check("G378-11: Run/sourceRun URLは候補AよりBを優先、閲覧だけで保存値を変えない",async()=>{
  assert.equal(completed.length,3);const rows=[];
  for(const item of completed){await page.goto(f.origin+"/");await select().waitFor();await select().selectOption(f.gardenA);const before=await page.evaluate(k=>sessionStorage.getItem(k),KEY);await page.goto(item.url);await editor().getByRole("textbox").first().waitFor();assert.equal(await select().inputValue(),f.gardenB);assert.equal(await page.evaluate(k=>sessionStorage.getItem(k),KEY),before);assert.equal((await api(`/api/v1/drafts/${item.draftId}`)).text.length>0,true);await api(`/api/v1/drafts/${item.draftId}`,f.gardenA,404);rows.push({feature:item.feature,displayed:f.gardenB,stored:JSON.parse(before).gardenId});}
  const mail=completed.find(x=>x.feature==="mail");await page.goto(`${f.origin}/ai/mail?sourceRunId=${mail.runId}&organizationId=${f.gardenB}`);await select().waitFor();assert.equal(await select().inputValue(),f.gardenB);assert.equal(JSON.parse(await page.evaluate(k=>sessionStorage.getItem(k),KEY)).gardenId,f.gardenA);
  for(const feature of ["mail","seisaku","youroku","nurie","illust"]){await page.goto(`${f.origin}/ai/${feature}?runId=missing-run&organizationId=outside`);await page.getByRole("heading",{level:1}).waitFor();assert.equal(await editor().count(),0);const requests=posts.filter(x=>/\/(ai-runs|regenerations)$/u.test(x.path));assert.equal(requests.length,3);}
  return rows;
 });
 await check("G378-12/15: query/filterと既存Run/Draft/Version/Snapshot/credit不変",async()=>{
  assert.equal(completed.length,3);const before=await snapshot();const beforePosts=posts.length;
  await page.goto(f.origin+"/?filter=mail&keep=378#scope");await select().waitFor();await select().selectOption(f.gardenB);await select().selectOption(f.gardenA);assert.equal(new URL(page.url()).search,"?filter=mail&keep=378");assert.equal(new URL(page.url()).hash,"#scope");await page.reload();await select().waitFor();assert.equal(await select().inputValue(),f.gardenA);
  for(const item of completed){assert.equal((await api(`/api/v1/ai-runs/${item.runId}`)).result.content.length>0,true);assert.equal(hash((await api(`/api/v1/drafts/${item.draftId}`)).text),item.savedSha);assert.equal((await api(`/api/v1/drafts/${item.draftId}/versions`)).items.length,1);assert.equal(hash((await api(`/api/v1/shared-artifacts/${item.snapshotId}`)).content),item.savedSha);}
  const after=await snapshot();assert.deepEqual(after,before);assert.equal(posts.length,beforePosts);return {before,after,additionalBusinessPosts:posts.length-beforePosts};
 });
 await check("G378-11-extension: URL表示Bからhook既定Aへの明示切替を保存する",async()=>{
  const item=completed.find(x=>x.feature==="mail");assert.ok(item);await page.evaluate(k=>sessionStorage.removeItem(k),KEY);await page.goto(item.url);await editor().getByRole("textbox").first().waitFor();assert.equal(await select().inputValue(),f.gardenB);await select().selectOption(f.gardenA);
  const dialog=page.getByRole("dialog",{name:"入力内容を破棄しますか？",exact:true});if(await dialog.count())await dialog.getByRole("button",{name:"破棄して園を切り替える",exact:true}).click();await page.waitForFunction(id=>document.querySelector(".garden-panel select")?.value===id,f.gardenA);const storage=await page.evaluate(k=>sessionStorage.getItem(k),KEY);report.urlExplicitSelection={from:f.gardenB,to:f.gardenA,storage,url:page.url()};assert.equal(storage===null?null:JSON.parse(storage).gardenId,f.gardenA);
 });
 report.posts=posts;report.after=await f.correlation();report.completed=completed;
}catch(e){report.error=e.stack;}
finally{if(page)report.video=await page.video().path();if(context)await context.close();if(browser)await browser.close();if(f){await f.stop();report.fixtureAudit=f.audit;}if(report.video)report.videoSha256=hash(await readFile(report.video));report.finishedAt=new Date().toISOString();await writeFile(out+"/results.json",JSON.stringify(report,null,2));console.log(JSON.stringify({path:out+"/results.json",error:report.error}));process.exitCode=report.error||report.cases.some(x=>x.status!=="pass")?1:0;}
