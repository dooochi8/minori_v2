const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function assertLocalTarget(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`fuzz:api の実行先が URL ではない: ${value}`);
  }
  if (!["http:", "https:"].includes(url.protocol) || !LOOPBACK_HOSTS.has(url.hostname) || url.username !== "" || url.password !== "") {
    throw new Error(`fuzz:api はローカル（localhost・127.0.0.1・[::1]）以外へ送らない: ${url.protocol}//${url.host}`);
  }
  return url;
}

export class TargetUnreachableError extends Error {
  constructor(origin, cause) {
    super(`fuzz:api の実行先 ${origin} と通信できない: ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
    this.name = "TargetUnreachableError";
  }
}
