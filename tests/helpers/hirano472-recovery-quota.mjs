import assert from 'node:assert/strict';
export default async function({page,note}){
 const posts=[];page.on('request',r=>{if(r.method()==='POST'&&/\/ai-runs(?:\/[^/]+\/regenerations)?$/.test(r.url()))posts.push({url:r.url(),key:r.headers()['idempotency-key'],body:r.postDataJSON()});});
 const observe=async label=>JSON.parse(await page.getByLabel(label).textContent());
 const send=async()=>{await page.getByRole('button',{name:'確認へ進む',exact:true}).click();await page.getByRole('button',{name:'確認してMock生成',exact:true}).click();};
 await page.getByRole('button',{name:'テスト用にログイン',exact:true}).click();await page.getByText('ローカルMockで実行可能',{exact:false}).waitFor();await send();await page.getByText(/Run .* ／ succeeded/).waitFor();await page.waitForFunction(()=>JSON.parse(document.querySelector('[aria-label="編集値の観測"]').textContent).kind==='ready');
 const parent=await observe('実行状態の観測'),editor=await observe('編集値の観測');
 await page.route(/\/api\/v1\/ai-runs\/[^/]+\/regenerations$/,r=>r.abort('failed'),{times:1});await send();await page.getByRole('button',{name:'同じ内容で受付を確認',exact:true}).waitFor();
 let response;await page.route(/\/api\/v1\/ai-runs\/[^/]+\/regenerations$/,async route=>{const r=await route.fetch();const b=await r.body();response={status:r.status(),body:JSON.parse(b.toString())};await route.fulfill({response:r,body:b});},{times:1});
 await page.getByRole('button',{name:'同じ内容で受付を確認',exact:true}).click();await page.getByText('利用枠を超えています。入力内容を保持しています。利用枠を確認してから、もう一度操作してください。',{exact:true}).waitFor();
 const after=await observe('実行状態の観測');assert.equal(response.status,429);assert.equal(after.kind,'ready','quota confirmation must retain parent ready state');assert.equal(after.runId,parent.runId);assert.equal(new URL(page.url()).searchParams.get('runId'),parent.runId);assert.deepEqual(posts[1],posts[2]);
 await send();await page.waitForFunction(()=>JSON.parse(document.querySelector('[aria-label="受付の観測"]').textContent).kind==='quota_rejected');const retry=await observe('受付の観測');assert.equal(posts.length,4);
 note('confirmed-regen-quota-retains-parent',{parent,editor,response,after,retry,url:page.url(),posts});return{parent,editor,response,after,retry,posts};
}
