import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {writeFile,mkdir,readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {SEISAKU_FIXTURES,SEISAKU_OUTPUT_FIELDS} from '../../packages/contracts/dist/index.js';
const [command, target, directory, ...options] = process.argv.slice(2);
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
