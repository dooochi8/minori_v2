import type { CancelScheduled } from "./scheduler.js";

export type FrameClock = {
  readonly request: (onFrame: (now: number) => void) => number;
  readonly cancel: (handle: number) => void;
};

const browserFrames: FrameClock = {
  request: (onFrame) => window.requestAnimationFrame(onFrame),
  cancel: (handle) => window.cancelAnimationFrame(handle),
};

export function runFrames(onFrame: (elapsedMs: number) => "continue" | "stop", clock: FrameClock = browserFrames): CancelScheduled {
  let startedAt: number | null = null;
  let running = true;
  let handle = clock.request(tick);
  function tick(now: number) {
    startedAt ??= now;
    const next = onFrame(now - startedAt);
    if (running && next === "continue") handle = clock.request(tick);
  }
  return () => {
    running = false;
    clock.cancel(handle);
  };
}
