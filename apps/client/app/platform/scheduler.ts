export type CancelScheduled = () => void;

export function scheduleAfter(delayMs: number, task: () => void): CancelScheduled {
  const timer = setTimeout(task, delayMs);
  return () => clearTimeout(timer);
}

export function waitFor(delayMs: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const cancel = scheduleAfter(delayMs, () => {
      signal?.removeEventListener("abort", onAbort);
      resolve(true);
    });
    function onAbort() {
      cancel();
      resolve(false);
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
