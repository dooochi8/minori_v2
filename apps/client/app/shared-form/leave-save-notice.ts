import { webStorage } from "../platform/web-storage.js";

type LeaveSaveScope = {
  readonly userId: string;
  readonly organizationId: string;
  readonly featureId: string;
};

type LeaveSaveStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const memory = new Set<string>();

function noticeKey(scope: LeaveSaveScope, artifactId: string): string {
  return `minori:editor-leave-save-failed:${scope.userId}:${scope.organizationId}:${scope.featureId}:${artifactId}`;
}

function noticeStorage(storage?: LeaveSaveStorage): LeaveSaveStorage | null {
  if (storage) return storage;
  try {
    if (typeof window === "undefined") return null;
    return webStorage("session");
  } catch {
    return null;
  }
}

export function markLeaveSaveFailed(scope: LeaveSaveScope, artifactId: string, storage?: LeaveSaveStorage): void {
  const key = noticeKey(scope, artifactId);
  const store = noticeStorage(storage);
  if (store) {
    try {
      store.setItem(key, "1");
      // 書けた印をメモリにも残すと、次の読み失敗で案内が二度出る。
      memory.delete(key);
      return;
    } catch {
      memory.add(key);
      return;
    }
  }
  memory.add(key);
}

export function takeLeaveSaveFailed(scope: LeaveSaveScope, artifactId: string, storage?: LeaveSaveStorage): boolean {
  const key = noticeKey(scope, artifactId);
  const store = noticeStorage(storage);
  if (store) {
    try {
      if (store.getItem(key) === "1") {
        store.removeItem(key);
        memory.delete(key);
        return true;
      }
    } catch {
      return memory.delete(key);
    }
  }
  return memory.delete(key);
}
