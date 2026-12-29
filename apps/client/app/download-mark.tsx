import { useState } from "react";

import { JellyDoneMark } from "./jelly-done-mark.js";
import { useScheduledTask } from "./platform/use-scheduled-task.js";
import "./download-mark.css";

export const SAVED_SHOWN_MS = 2000;

export function DownloadMark({ saveSequence, lastSaveSucceeded }: { readonly saveSequence: number; readonly lastSaveSucceeded: boolean }) {
  const [settledSequence, setSettledSequence] = useState(saveSequence);
  const saved = lastSaveSucceeded && saveSequence !== settledSequence;
  useScheduledTask(saved ? saveSequence : null, SAVED_SHOWN_MS, () => setSettledSequence(saveSequence));
  return <JellyDoneMark key={saveSequence} icon="download" done={saved} />;
}
