const DATABASE = "minori-offline-drafts";
const STORES = ["drafts", "user-generations"];

function openDatabase() {
  const { promise, resolve, reject } = Promise.withResolvers();
  const request = globalThis.indexedDB.open(DATABASE);
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
  return promise;
}

export async function holdDraftStorage(t) {
  const database = await openDatabase();
  const transaction = database.transaction(STORES, "readwrite");
  const closed = Promise.withResolvers();
  transaction.oncomplete = () => {
    database.close();
    closed.resolve();
  };
  const store = transaction.objectStore(STORES[0]);
  let held = true;
  const keepOpen = () => {
    if (held) store.count().onsuccess = keepOpen;
  };
  keepOpen();
  const release = () => {
    held = false;
    return closed.promise;
  };
  t.after(release);
  return release;
}
