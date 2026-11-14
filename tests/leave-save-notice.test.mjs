import assert from 'node:assert/strict';
import test from 'node:test';
import { markLeaveSaveFailed, takeLeaveSaveFailed } from '../apps/client/dist/types/app/shared-form/leave-save-notice.js';

const scope = { userId: 'user-a', organizationId: 'garden-a', featureId: 'mail' };

function storage() {
  const items = new Map();
  return {
    entries: () => [...items.entries()],
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => { items.set(key, value); },
    removeItem: (key) => { items.delete(key); },
  };
}

test('markのあとtakeはtrueで印を消し、2回目はfalse', () => {
  const store = storage();
  markLeaveSaveFailed(scope, 'artifact-a', store);
  assert.equal(takeLeaveSaveFailed(scope, 'artifact-a', store), true);
  assert.deepEqual(store.entries(), []);
  assert.equal(takeLeaveSaveFailed(scope, 'artifact-a', store), false);
});

test('別のartifact・園・利用者・機能ではfalse', () => {
  const store = storage();
  markLeaveSaveFailed(scope, 'artifact-a', store);
  assert.equal(takeLeaveSaveFailed(scope, 'artifact-b', store), false);
  assert.equal(takeLeaveSaveFailed({ ...scope, organizationId: 'garden-b' }, 'artifact-a', store), false);
  assert.equal(takeLeaveSaveFailed({ ...scope, userId: 'user-b' }, 'artifact-a', store), false);
  assert.equal(takeLeaveSaveFailed({ ...scope, featureId: 'youroku' }, 'artifact-a', store), false);
  assert.equal(takeLeaveSaveFailed(scope, 'artifact-a', store), true);
});

test('markしていなければfalse', () => {
  assert.equal(takeLeaveSaveFailed(scope, 'artifact-none', storage()), false);
});

test('storageの値は1だけで本文を含まない', () => {
  const store = storage();
  const body = '園児の本文です';
  markLeaveSaveFailed(scope, 'artifact-a', store);
  assert.deepEqual(store.entries(), [['minori:editor-leave-save-failed:user-a:garden-a:mail:artifact-a', '1']]);
  assert.equal(JSON.stringify(store.entries()).includes(body), false);
});

test('storageのgetItemとsetItemが例外を投げるときはメモリで同じ動きになる', () => {
  const blocked = {
    getItem() { throw new Error('sessionStorage blocked'); },
    setItem() { throw new Error('sessionStorage blocked'); },
    removeItem() { throw new Error('sessionStorage blocked'); },
  };
  const isolated = { userId: 'user-mem', organizationId: 'garden-mem', featureId: 'seisaku' };
  assert.equal(takeLeaveSaveFailed(isolated, 'artifact-m', blocked), false);
  markLeaveSaveFailed(isolated, 'artifact-m', blocked);
  assert.equal(takeLeaveSaveFailed(isolated, 'artifact-other', blocked), false);
  assert.equal(takeLeaveSaveFailed({ ...isolated, organizationId: 'other' }, 'artifact-m', blocked), false);
  assert.equal(takeLeaveSaveFailed({ ...isolated, userId: 'other' }, 'artifact-m', blocked), false);
  assert.equal(takeLeaveSaveFailed({ ...isolated, featureId: 'mail' }, 'artifact-m', blocked), false);
  assert.equal(takeLeaveSaveFailed(isolated, 'artifact-m', blocked), true);
  assert.equal(takeLeaveSaveFailed(isolated, 'artifact-m', blocked), false);
});

test('setItemが失敗した印は、その後storageが空でも一度だけtrue', () => {
  const isolated = { userId: 'user-mix', organizationId: 'garden-mix', featureId: 'mail' };
  const items = new Map();
  let failWrite = true;
  const store = {
    getItem: (key) => items.get(key) ?? null,
    setItem(key, value) { if (failWrite) throw new Error('quota'); items.set(key, value); },
    removeItem: (key) => { items.delete(key); },
  };
  markLeaveSaveFailed(isolated, 'artifact-mix', store);
  failWrite = false;
  assert.deepEqual([...items.entries()], []);
  assert.equal(takeLeaveSaveFailed(isolated, 'artifact-mix', store), true);
  assert.equal(takeLeaveSaveFailed(isolated, 'artifact-mix', store), false);
});

test('storageへ書けた印は、読み失敗のあとでも一度だけtrue', () => {
  const isolated = { userId: 'user-once', organizationId: 'garden-once', featureId: 'mail' };
  const items = new Map();
  let failRead = false;
  const store = {
    getItem(key) { if (failRead) throw new Error('blocked'); return items.get(key) ?? null; },
    setItem: (key, value) => { items.set(key, value); },
    removeItem: (key) => { items.delete(key); },
  };
  markLeaveSaveFailed(isolated, 'artifact-once', store);
  failRead = true;
  assert.equal(takeLeaveSaveFailed(isolated, 'artifact-once', store), false);
  failRead = false;
  assert.equal(takeLeaveSaveFailed(isolated, 'artifact-once', store), true);
  assert.equal(takeLeaveSaveFailed(isolated, 'artifact-once', store), false);
});

test('sessionStorageの取得が例外でもメモリで一度だけtrue', () => {
  const isolated = { userId: 'user-sec', organizationId: 'garden-sec', featureId: 'mail' };
  const previous = globalThis.window;
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { get sessionStorage() { throw new Error('SecurityError'); } },
  });
  try {
    assert.doesNotThrow(() => markLeaveSaveFailed(isolated, 'artifact-sec'));
    assert.equal(takeLeaveSaveFailed(isolated, 'artifact-sec'), true);
    assert.equal(takeLeaveSaveFailed(isolated, 'artifact-sec'), false);
  } finally {
    if (previous === undefined) delete globalThis.window;
    else globalThis.window = previous;
  }
});

test('windowがないときにstorageを渡さなくても例外にせず一度だけtrue', () => {
  const isolated = { userId: 'user-ssr', organizationId: 'garden-ssr', featureId: 'illust' };
  assert.equal(typeof globalThis.window, 'undefined');
  assert.doesNotThrow(() => markLeaveSaveFailed(isolated, 'artifact-ssr'));
  assert.equal(takeLeaveSaveFailed(isolated, 'artifact-ssr'), true);
  assert.equal(takeLeaveSaveFailed(isolated, 'artifact-ssr'), false);
});
