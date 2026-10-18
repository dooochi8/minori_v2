import assert from 'node:assert/strict';
import { TEXT_FIELDS } from '../../packages/contracts/dist/index.js';

const postPath = /\/api\/v1\/(?:organizations\/[^/]+\/ai-runs|ai-runs\/[^/]+\/regenerations)$/;
const runPath = /\/api\/v1\/ai-runs\/[^/?]+$/;
const protectedKeys = new Set(['feature', 'organizationId', 'runId', 'artifactId']);
const displayQuery = (params) => [...params].filter(([key]) => !protectedKeys.has(key));

export default async function ({ page, note }) {
  const posts = [], gets = [], cases = [], mismatches = [];
  const initialURL = new URL(page.url());
  const onRequest = (request) => {
    if (request.method() === 'POST' && postPath.test(new URL(request.url()).pathname)) {
      posts.push({ url: request.url(), key: request.headers()['idempotency-key'], body: request.postDataJSON() });
    }
    if (request.method() === 'GET' && runPath.test(new URL(request.url()).pathname)) gets.push(request.url());
  };
  page.on('request', onRequest);
  const observation = async (label) => JSON.parse(await page.getByLabel(label).textContent());
  const saved = (expected) => page.waitForFunction((value) => {
    const output = document.querySelector('[aria-label="編集値の観測"]');
    if (!output) return false;
    const state = JSON.parse(output.textContent);
    return state.kind === 'ready' && !state.dirty && state.operation === null
      && state.artifactId === new URL(location.href).searchParams.get('artifactId')
      && (value === null || JSON.stringify(state.value) === JSON.stringify(value));
  }, expected ?? null);
  const updateQuery = async (query) => {
    const before = new URL(page.url());
    await page.getByLabel('検証用の表示query', { exact: true }).fill(query);
    await page.getByRole('button', { name: '表示queryをRouterで更新', exact: true }).click();
    await page.waitForFunction((expected) => {
      const output = document.querySelector('[aria-label="Router queryの観測"]');
      return output && [...new URLSearchParams(output.textContent)]
        .filter(([key]) => !['feature', 'organizationId', 'runId', 'artifactId'].includes(key))
        .map((entry) => JSON.stringify(entry)).join('|') === expected;
    }, [...new URLSearchParams(query)].map((entry) => JSON.stringify(entry)).join('|'));
    const after = new URL(page.url());
    for (const key of protectedKeys) assert.equal(after.searchParams.get(key), before.searchParams.get(key), `query control changed ${key}`);
    return displayQuery(after.searchParams);
  };
  const send = async () => {
    await page.getByRole('button', { name: '確認へ進む', exact: true }).click();
    await page.getByRole('button', { name: '確認してMock生成', exact: true }).click();
  };
  const confirmTwice = () => page.evaluate(() => {
    const button = [...document.querySelectorAll('button')].find((item) => item.textContent === '同じ内容で受付を確認');
    if (!button) throw new Error('confirmation button missing');
    button.click(); button.click();
  });

  try {
    await page.getByRole('button', { name: 'テスト用にログイン', exact: true }).click();
    await page.getByText('ローカルMockで実行可能', { exact: false }).waitFor();
    for (const feature of ['mail', 'seisaku', 'youroku']) {
      for (const timing of ['before-confirm', 'during-confirm']) {
        const url = new URL(initialURL);
        url.search = new URLSearchParams({ feature, organizationId: 'preview-garden' }).toString();
        await page.goto(url.href);
        await page.getByText('ローカルMockで実行可能', { exact: false }).waitFor();
        let parentRunId = null;
        for (const kind of ['initial', 'regeneration']) {
          const seed = Object.fromEntries(TEXT_FIELDS[feature].map((field, index) => [field,
            index === 0 ? '' : index === 1 ? ' \n  ' : ` ${timing}:${kind}:${feature}:${field}\n\n末尾  `]));
          if (kind === 'regeneration') {
            const fields = page.locator('section[aria-label="下書きの編集と保存"] textarea');
            assert.equal(await fields.count(), TEXT_FIELDS[feature].length);
            for (const [index, field] of TEXT_FIELDS[feature].entries()) await fields.nth(index).fill(seed[field]);
            await saved(seed);
          }
          await page.getByLabel('生成前の手動編集を引き継ぐ').check();
          await page.getByLabel('生成前の編集（JSON）').fill(JSON.stringify(seed));
          await updateQuery('display=small&remove=obsolete&tag=old-one&tag=old-two&untouched=%20keep%20');
          let original;
          await page.route(postPath, async (route) => {
            const response = await route.fetch();
            original = { status: response.status(), body: JSON.parse((await response.body()).toString()) };
            await route.abort('failed');
          }, { times: 1 });
          const start = posts.length;
          await send();
          await page.getByRole('button', { name: '同じ内容で受付を確認', exact: true }).waitFor();
          assert.equal(original.status, 202, 'unknown must follow a real accepted POST');
          assert.equal((await observation('受付の観測')).kind, 'acceptance_unknown');
          assert.equal(posts.length, start + 1);
          assert.equal(kind === 'regeneration', posts[start].url.endsWith(`/${parentRunId}/regenerations`));
          const storage = await page.evaluate(() => Object.fromEntries(Object.entries(sessionStorage).filter(([key]) => key.includes('text-pending'))));
          assert.deepEqual(Object.values(storage), [posts[start].key]);
          // Changing current form state must not replace the original attempt callback's retained draft.
          await page.getByLabel('生成前の編集（JSON）').fill(JSON.stringify(Object.fromEntries(TEXT_FIELDS[feature].map((field) => [field, 'later form value']))));
          await page.getByLabel('生成前の手動編集を引き継ぐ').uncheck();
          const query = 'display=large&added=panel&tag=new-one&tag=new-two&untouched=%20keep%20';
          let expectedQuery, confirmed;
          const ready = Promise.withResolvers(), release = Promise.withResolvers();
          await page.route(runPath, (route) => route.abort('failed'), { times: 1 });
          await page.route(postPath, async (route) => {
            try {
              const response = await route.fetch();
              const bytes = await response.body();
              confirmed = { status: response.status(), body: JSON.parse(bytes.toString()) };
              ready.resolve();
              await release.promise;
              const headers = { ...response.headers() };
              for (const key of ['content-length', 'content-encoding', 'transfer-encoding', 'connection', 'keep-alive']) delete headers[key];
              await route.fulfill({ status: response.status(), headers, body: bytes });
            } catch (error) { ready.reject(error); throw error; }
          }, { times: 1 });
          try {
            if (timing === 'before-confirm') expectedQuery = await updateQuery(query);
            await confirmTwice();
            await ready.promise;
            assert.equal(confirmed.status, 202, 'confirmation must hold a real POST 202');
            assert.equal(confirmed.body.run_id, original.body.run_id);
            assert.equal(posts.length, start + 2, 'double confirmation must issue only one retry POST');
            assert.deepEqual(posts[start + 1], posts[start], 'retry must preserve key, body and parent URL');
            if (timing === 'during-confirm') expectedQuery = await updateQuery(query);
          } finally { release.resolve(); }
          await page.getByRole('button', { name: '実行結果を再確認', exact: true }).waitFor();
          const accepted = await observation('受付の観測');
          assert.equal(accepted.runId, original.body.run_id);
          assert.equal(accepted.parentRunId, parentRunId);
          assert.equal(accepted.targetMatches, true, 'original callback must receive the active target identity');
          const actualQuery = displayQuery(new URL(page.url()).searchParams);
          const queryPreserved = JSON.stringify(actualQuery) === JSON.stringify(expectedQuery);
          if (!queryPreserved) mismatches.push({ feature, kind, timing, expected: expectedQuery, actual: actualQuery });
          const getStart = gets.length;
          await page.getByRole('button', { name: '実行結果を再確認', exact: true }).click();
          await page.getByText(new RegExp(`Run ${accepted.runId} ／ succeeded`)).waitFor();
          const newArtifact = page.getByRole('button', { name: '新しい成果物を編集', exact: true });
          if (kind === 'regeneration' && await newArtifact.count()) await newArtifact.click();
          await saved(seed);
          const draft = await observation('編集値の観測');
          assert.deepEqual(draft.value, seed, 'original manual blank/whitespace draft must carry across confirmation');
          assert.equal(posts.length, start + 2, 'accepted observation retry must be GET-only');
          assert.ok(gets.length > getStart, 'observation retry must GET the accepted run');
          assert.ok(gets.slice(getStart).every((get) => new URL(get).pathname.endsWith(`/${accepted.runId}`)));
          assert.equal(await page.evaluate(() => Object.keys(sessionStorage).filter((key) => key.includes('text-pending')).length), 0);
          const result = { feature, kind, timing, original, confirmed, accepted, expectedQuery, actualQuery, queryPreserved, posts: posts.slice(start), observationRetryGETs: gets.slice(getStart), draft, expectedSeed: seed };
          cases.push(result);
          note('query-recovery-case', result);
          parentRunId = accepted.runId;
        }
      }
    }
    assert.equal(cases.length, 12);
    assert.deepEqual(mismatches, [], 'accepted navigation must preserve the latest committed unrelated query (add/change/remove/duplicates)');
    return { cases, posts, gets };
  } finally { page.off('request', onRequest); }
}
