import { scheduleAfter } from "./scheduler.js";

export interface Connectivity {
  readonly isOffline: () => boolean;
  readonly waitForRetry: (delayMs: number, signal?: AbortSignal) => Promise<void>;
}

function isBrowserOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

function waitForRetryOrOnline(delayMs: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const listening = new AbortController();
    const settle = () => {
      listening.abort();
      cancel();
      resolve();
    };
    const cancel = scheduleAfter(delayMs, settle);
    signal?.addEventListener("abort", settle, { once: true, signal: listening.signal });
    if (typeof window !== "undefined") {
      window.addEventListener("online", settle, { once: true, signal: listening.signal });
    }
  });
}

export const browserConnectivity: Connectivity = {
  isOffline: isBrowserOffline,
  waitForRetry: waitForRetryOrOnline,
};
