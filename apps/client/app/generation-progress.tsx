import { useState } from "react";

import { JellyWaiting, type WaitingIconName } from "./jelly-waiting.js";
import { useScheduledTask } from "./platform/use-scheduled-task.js";
import "./generation-progress.css";

const SECOND_MS = 1000;

export function GenerationProgress({ icon, label, now = Date.now }: { readonly icon: WaitingIconName; readonly label: string; readonly now?: () => number }) {
  const [startedAt] = useState(now);
  const [tick, setTick] = useState(0);
  const elapsedMs = Math.max(0, now() - startedAt);
  useScheduledTask(tick, SECOND_MS - (elapsedMs % SECOND_MS), () => setTick((count) => count + 1));
  return (
    <p className="generation-progress">
      <span className="generation-progress__icon"><JellyWaiting icon={icon} /></span>
      <span className="generation-progress__label">{label}</span>
      <span className="generation-progress__elapsed" aria-hidden="true">{Math.floor(elapsedMs / SECOND_MS)}秒</span>
    </p>
  );
}
