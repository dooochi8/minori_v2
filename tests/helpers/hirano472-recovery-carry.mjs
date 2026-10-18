import assert from 'node:assert/strict';
import {TEXT_FIELDS} from '../../packages/contracts/dist/index.js';
export default async function({page,note}){
 const posts=[],cases=[];page.on('request',r=>{if(r.method()==='POST'&&/\/ai-runs(?:\/[^/]+\/regenerations)?$/.test(r.url()))posts.push({url:r.url(),key:r.headers()['idempotency-key'],body:r.postDataJSON()});});
 const state=async()=>JSON.parse(await page.getByLabel('編集値の観測').textContent()),receipt=async()=>JSON.parse(await page.getByLabel('受付の観測').textContent());
 const saved=async()=>page.waitForFunction(()=>{const o=document.querySelector('[aria-label="編集値の観測"]');if(!o)return false;const s=JSON.parse(o.textContent);return s.kind==='ready'&&!s.dirty&&s.operation===null&&s.artifactId===new URL(location.href).searchParams.get('artifactId');});
 const send=async()=>{await page.getByRole('button',{name:'確認へ進む',exact:true}).click();await page.getByRole('button',{name:'確認してMock生成',exact:true}).click();};
 await page.getByRole('button',{name:'テスト用にログイン',exact:true}).click();await page.getByText('ローカルMockで実行可能',{exact:false}).waitFor();
 for(const feature of ['mail','seisaku','youroku']){
  await page.getByRole('combobox',{name:/^機能/}).selectOption(feature);await page.getByText('ローカルMockで実行可能',{exact:false}).waitFor();let previous=null;
  for(const kind of ['initial','regeneration']){
   const seed=Object.fromEntries(TEXT_FIELDS[feature].map((field,i)=>[field,i===0?'':` ${kind}:${feature}:${field}\n\n末尾  `]));
   if(kind==='regeneration'){
    await page.locator('section[aria-label="下書きの編集と保存"] textarea').last().fill(seed[TEXT_FIELDS[feature].at(-1)]);await saved();Object.assign(seed,(await state()).value);
   }
   await page.getByLabel('生成前の手動編集を引き継ぐ').check();await page.getByLabel('生成前の編集（JSON）').fill(JSON.stringify(seed));
   let original;await page.route(/\/api\/v1\/(?:organizations\/[^/]+\/ai-runs|ai-runs\/[^/]+\/regenerations)$/,async route=>{const r=await route.fetch();const bytes=await r.body();original={status:r.status(),body:JSON.parse(bytes.toString())};assert.equal(r.status(),202);await route.abort('failed');},{times:1});
   const start=posts.length;await send();await page.getByRole('button',{name:'同じ内容で受付を確認',exact:true}).waitFor();assert.equal((await receipt()).kind,'acceptance_unknown');assert.equal(await page.getByRole('button',{name:'実行結果を再確認',exact:true}).count(),0);
   const storage=await page.evaluate(()=>Object.fromEntries(Object.entries(sessionStorage).filter(([k])=>k.includes('text-pending'))));assert.equal(Object.keys(storage).length,1);assert.equal(Object.values(storage)[0],posts[start].key);assert.equal(Object.values(storage).includes(JSON.stringify(posts[start].body)),false);
   await page.route(/\/api\/v1\/ai-runs\/[^/?]+$/,r=>r.abort('failed'),{times:1});
   await page.evaluate(()=>{const b=[...document.querySelectorAll('button')].find(x=>x.textContent==='同じ内容で受付を確認');b.click();b.click();});
   await page.getByRole('button',{name:'実行結果を再確認',exact:true}).waitFor();assert.equal(posts.length,start+2);assert.deepEqual(posts[start],posts[start+1]);const accepted=await receipt();assert.equal(accepted.runId,original.body.run_id);assert.equal(accepted.parentRunId,previous);assert.equal(accepted.targetMatches,true);
   const n=posts.length;await page.getByRole('button',{name:'実行結果を再確認',exact:true}).click();await page.getByText(new RegExp('Run '+accepted.runId+' ／ succeeded')).waitFor();if(kind==='regeneration' && await page.getByRole('button',{name:'新しい成果物を編集',exact:true}).count())await page.getByRole('button',{name:'新しい成果物を編集',exact:true}).click();await saved();assert.equal(posts.length,n);assert.equal(await page.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.includes('text-pending')).length),0);
   const actual=await state();assert.deepEqual(actual.value,seed,'confirmation must preserve all manual fields');
   cases.push({feature,kind,original,accepted,posts:posts.slice(start),draft:actual,expectedSeed:seed});note('same-key-body-confirm-and-get-only',{feature,kind,runId:accepted.runId,parentRunId:previous,posts:2,getRetryAdditionalPOST:0});previous=accepted.runId;
  }
 }
 return{cases,posts};
}
