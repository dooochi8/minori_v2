import { useState } from "react";

import { useScheduledTask } from "./platform/use-scheduled-task.js";
import "./generation-progress.css";

const SECOND_MS = 1000;

export function GenerationProgress({ label }: { readonly label: string }) {
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  useScheduledTask(elapsedSeconds, SECOND_MS, () => setElapsedSeconds((seconds) => seconds + 1));
  return (
    <p className="generation-progress">
      <span className="generation-progress__label">{label}</span>
      <span className="generation-progress__elapsed" aria-hidden="true">{elapsedSeconds}秒</span>
    </p>
  );
}
