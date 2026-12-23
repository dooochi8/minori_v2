import { useState } from "react";

import { advanceGenerationDone, GENERATION_DONE_IDLE, generationDoneShown, sameGenerationDoneTracker, type GenerationSignal } from "./generation-done.js";

export function useGenerationDone(signal: GenerationSignal, acceptedRunId: string | null): boolean {
  const [tracker, setTracker] = useState(GENERATION_DONE_IDLE);
  const next = advanceGenerationDone(tracker, signal, acceptedRunId);
  if (!sameGenerationDoneTracker(next, tracker)) setTracker(next);
  return generationDoneShown(next, signal);
}
