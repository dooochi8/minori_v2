import { useState } from "react";

import { CheckMark } from "./check-mark.js";
import { StrokeIcon } from "./line-icon.js";
import { useScheduledTask } from "./platform/use-scheduled-task.js";
import "./download-mark.css";

export const SAVED_SHOWN_MS = 2000;
const ARROW = "M12 4v11M7 10.5l5 5 5-5M5 20h14";

export function DownloadMark({ saveSequence, lastSaveSucceeded }: { readonly saveSequence: number; readonly lastSaveSucceeded: boolean }) {
  const [settledSequence, setSettledSequence] = useState(saveSequence);
  const saved = lastSaveSucceeded && saveSequence !== settledSequence;
  useScheduledTask(saved ? saveSequence : null, SAVED_SHOWN_MS, () => setSettledSequence(saveSequence));
  return (
    <span className="download-mark" data-saved={saved || undefined} aria-hidden="true">
      <StrokeIcon d={ARROW} className="download-mark__arrow" />
      <CheckMark key={saveSequence} className="download-mark__check" drawn={saved} />
    </span>
  );
}
