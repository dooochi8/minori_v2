export type CancelScheduled = () => void;

export function scheduleAfter(delayMs: number, task: () => void): CancelScheduled {
  const timer = setTimeout(task, delayMs);
  return () => clearTimeout(timer);
}

export function wait(delayMs: number): Promise<void> {
  return new Promise((resolve) => { scheduleAfter(delayMs, resolve); });
}
