export type CancelScheduled = () => void;

export function scheduleAfter(delayMs: number, task: () => void): CancelScheduled {
  const timer = setTimeout(task, delayMs);
  return () => clearTimeout(timer);
}
