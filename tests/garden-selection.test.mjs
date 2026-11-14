import assert from "node:assert/strict";
import test from "node:test";
import { createGardenSelectionStore, GARDEN_SELECTION_KEY } from "../apps/client/dist/types/app/garden-selection.js";

function storage(raw = null) {
  const values = new Map(raw === null ? [] : [[GARDEN_SELECTION_KEY, raw]]);
  const calls = [];
  return { values, calls, getItem(key) { calls.push(["get", key]); return values.get(key) ?? null; }, setItem(key, value) { calls.push(["set", key]); values.set(key, value); }, removeItem(key) { calls.push(["remove", key]); values.delete(key); } };
}
const record = (userId = "user-a", gardenId = "garden-b") => JSON.stringify({ version: 1, userId, gardenId });

test("boundedな本人と園の一件だけを保存し、新しいadapterで復元する", () => {
  const backing = storage(); const store = createGardenSelectionStore(() => backing);
  assert.equal(store.write("user-a", "garden-b"), "stored");
  assert.equal(backing.values.size, 1);
  assert.deepEqual(JSON.parse(backing.values.get(GARDEN_SELECTION_KEY)), { version: 1, userId: "user-a", gardenId: "garden-b" });
  assert.equal(createGardenSelectionStore(() => backing).read("user-a"), "garden-b");
  assert.equal(store.read("user-b"), undefined);
});

test("未知版・malformed・過大値・余計な情報・不正IDを候補にしない", () => {
  for (const raw of ["{", "null", "[]", record("", "b"), record(" a", "b"), record("a", "b "), record("a", "x".repeat(129)), JSON.stringify({ version: 2, userId: "user-a", gardenId: "garden-b" }), record().replace("}", ',"role":"owner"}'), " ".repeat(2049), record("x".repeat(129))]) {
    assert.equal(createGardenSelectionStore(() => storage(raw)).read("user-a"), undefined, raw.slice(0,100));
  }
  const backing = storage(); const store = createGardenSelectionStore(() => backing);
  for (const id of ["", " ", " x", "x ", "x".repeat(129)]) assert.equal(store.write(id, "b"), "invalid");
  assert.equal(backing.values.size, 0);
});

test("初回復元/同本人activateは候補を残し、本人切替とlogoutはscopeを失効する", () => {
  const backing = storage(record()); const store = createGardenSelectionStore(() => backing);
  const first = store.generation(); store.activate("user-a");
  assert.equal(store.read("user-a"), "garden-b");
  assert.equal(store.generation(), first);
  store.activate("user-b"); assert.equal(store.read("user-a"), undefined);assert.equal(backing.values.size,0);
  store.write("user-b", "garden-c"); const current=store.generation();
  store.clear("user-a");assert.equal(store.generation(),current);assert.equal(store.read("user-b"),"garden-c");
  store.clear("user-b");assert.equal(store.read("user-b"),undefined);assert.ok(store.generation()>current);
  store.activate("user-a");assert.equal(store.read("user-a"),undefined);
});

test("SSR/getter/get/set/remove拒否はthrowせず、未保存を明示しメモリへ縮退する", () => {
  for (const accessor of [() => null, () => { throw new Error("getter denied"); }, () => ({getItem(){throw new Error("get denied");},setItem(){throw new Error("quota");},removeItem(){throw new Error("remove denied");}})]) {
    const store=createGardenSelectionStore(accessor);
    assert.equal(store.read("user-a"),undefined);
    assert.equal(store.write("user-a","garden-b"),"memory_only");
    assert.equal(store.read("user-a"),"garden-b");
    assert.equal(store.clear("user-a"),"unavailable");
    assert.equal(store.read("user-a"),undefined);
    store.activate("user-a");assert.equal(store.read("user-a"),undefined);
  }
});

test("削除不能でも同document再loginに旧候補を復活させず、新本人候補は削除しない", () => {
  const backing=storage(record());backing.removeItem=()=>{throw new Error("denied");};
  const store=createGardenSelectionStore(()=>backing);store.activate("user-a");
  assert.equal(store.clear("user-a"),"unavailable");store.activate("user-a");
  assert.equal(store.read("user-a"),undefined);
  store.activate("user-b");assert.equal(store.read("user-b"),undefined);
  assert.equal(store.write("user-b","garden-c"),"stored");store.clear("user-a");
  assert.equal(store.read("user-b"),"garden-c");
});

test("永続候補だけを復元した後の一時的な読取拒否でも確定logoutの失効を残す", () => {
  for (const method of ["getter", "getItem"]) {
    const backing = storage(record());
    let denied = false;
    const originalGet = backing.getItem;
    backing.getItem = key => {
      if (denied && method === "getItem") throw new Error("temporary read denial");
      return originalGet(key);
    };
    const store = createGardenSelectionStore(() => {
      if (denied && method === "getter") throw new Error("temporary getter denial");
      return backing;
    });
    store.activate("user-a");
    assert.equal(store.read("user-a"), "garden-b");
    denied = true;
    const result = store.clear("user-a");
    denied = false;
    store.activate("user-a");
    assert.equal(store.read("user-a"), undefined);
    assert.equal(result, method === "getter" ? "unavailable" : "removed");
    store.write("user-a", "garden-c");
    assert.equal(store.read("user-a"), "garden-c");
  }
});

test("adapter未activateの初回401と読取拒否でも同documentの本人候補を失効する", () => {
  for (const method of ["getter", "getItem"]) {
    const backing = storage(record());
    let denied = true;
    const originalGet = backing.getItem;
    backing.getItem = key => {
      if (denied && method === "getItem") throw new Error("temporary read denial");
      return originalGet(key);
    };
    const store = createGardenSelectionStore(() => {
      if (denied && method === "getter") throw new Error("temporary getter denial");
      return backing;
    });
    const epoch = store.generation();
    const result = store.clear("user-a");
    denied = false;
    store.activate("user-a");
    assert.equal(store.read("user-a"), undefined);
    assert.equal(result, "unavailable");
    assert.equal(backing.values.has(GARDEN_SELECTION_KEY), false);
    assert.ok(store.generation() > epoch);
    store.write("user-a", "garden-c");
    assert.equal(store.read("user-a"), "garden-c");
  }
});

test("未activateの読取不能clearでも未知の別本人候補と現在の新本人候補を消さない", () => {
  const backing = storage(record("user-b", "garden-c"));
  let denied = true;
  const store = createGardenSelectionStore(() => {
    if (denied) throw new Error("temporary getter denial");
    return backing;
  });
  assert.equal(store.clear("user-a"), "unavailable");
  denied = false;
  store.activate("user-b");
  assert.equal(store.read("user-b"), "garden-c");
  const epoch = store.generation();
  store.clear("user-a");
  assert.equal(store.generation(), epoch);
  assert.equal(store.read("user-b"), "garden-c");
});

test("削除拒否中に別本人がlogoutしても元本人の失効記録を上書きしない", () => {
  for (const writeDenied of [false, true]) {
    const backing = storage(record());
    backing.removeItem = () => { throw new Error("remove denied"); };
    if (writeDenied) backing.setItem = () => { throw new Error("set denied"); };
    const store = createGardenSelectionStore(() => backing);
    store.activate("user-a");
    store.clear("user-a");
    store.activate("user-b");
    if (writeDenied) assert.equal(store.write("user-b", "garden-c"), "memory_only");
    store.clear("user-b");
    store.activate("user-a");
    assert.equal(store.read("user-a"), undefined);
    assert.equal(backing.values.get(GARDEN_SELECTION_KEY), record());
  }
});

test("古い物理候補の削除再試行は新しいmemory_only選択を消さない", () => {
  const backing = storage(record("user-a", "removed-garden"));
  backing.removeItem = () => { throw new Error("remove denied"); };
  backing.setItem = () => { throw new Error("set denied"); };
  const store = createGardenSelectionStore(() => backing);
  store.activate("user-a");
  store.forget("user-a");
  assert.equal(store.write("user-a", "garden-c"), "memory_only");
  store.activate("user-a");
  assert.equal(store.read("user-a"), "garden-c");
  store.clear("user-a");
  store.activate("user-a");
  assert.equal(store.read("user-a"), undefined);
});
