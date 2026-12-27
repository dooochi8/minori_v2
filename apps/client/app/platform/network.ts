import { scheduleAfter } from "./scheduler.js";

export interface Connectivity {
  readonly isOffline: () => boolean;
  readonly waitForRetry: (delayMs: number, signal?: AbortSignal) => Promise<boolean>;
}

function isBrowserOffline(): boolean {
  return typeof navigator !== "undefined" && navigator.onLine === false;
}

function waitForRetryOrOnline(delayMs: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const listening = new AbortController();
    const settle = (resumed: boolean) => {
      listening.abort();
      cancel();
      resolve(resumed);
    };
    const cancel = scheduleAfter(delayMs, () => settle(true));
    signal?.addEventListener("abort", () => settle(false), { once: true, signal: listening.signal });
    if (typeof window !== "undefined") {
      window.addEventListener("online", () => settle(true), { once: true, signal: listening.signal });
    }
  });
}

export const browserConnectivity: Connectivity = {
  isOffline: isBrowserOffline,
  waitForRetry: waitForRetryOrOnline,
};
