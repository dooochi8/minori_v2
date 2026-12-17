import { useState } from "react";

import { CheckMark } from "./check-mark.js";
import { useScheduledTask } from "./platform/use-scheduled-task.js";
import "./download-mark.css";

const SAVED_SHOWN_MS = 2000;
const ARROW = "M12 4v11M7 10.5l5 5 5-5M5 20h14";

export function DownloadMark({ savedCount }: { readonly savedCount: number }) {
  const [settledCount, setSettledCount] = useState(savedCount);
  const saved = savedCount !== settledCount;
  useScheduledTask(saved ? savedCount : null, SAVED_SHOWN_MS, () => setSettledCount(savedCount));
  return (
    <span className="download-mark" data-saved={saved || undefined} aria-hidden="true">
      <svg className="download-mark__arrow" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" focusable="false">
        <path d={ARROW} />
      </svg>
      <CheckMark className="download-mark__check" strokeClassName="download-mark__stroke" />
    </span>
  );
}
