import { useEffect } from "react";

import { scheduleAfter } from "./scheduler.js";
import { useLatest } from "./use-latest.js";

export function useScheduledTask(trigger: unknown, delayMs: number, task: () => void): void {
  const latest = useLatest(task);
  useEffect(() => {
    if (trigger === null) return;
    return scheduleAfter(delayMs, () => latest.current());
  }, [trigger, delayMs, latest]);
}
