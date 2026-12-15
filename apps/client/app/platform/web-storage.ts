export type WebStorageKind = "local" | "session";

export function webStorage(kind: WebStorageKind): Storage {
  return kind === "local" ? window.localStorage : window.sessionStorage;
}
