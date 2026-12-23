import { useState } from "react";

import { advanceGenerationDone, generationDoneShown, type GenerationDoneTracker, type GenerationSignal } from "./generation-done.js";

export function useGenerationDone(signal: GenerationSignal, acceptedRunId: string | null): boolean {
  const [tracker, setTracker] = useState<GenerationDoneTracker>(null);
  const next = advanceGenerationDone(tracker, signal, acceptedRunId);
  if (next !== tracker) setTracker(next);
  return generationDoneShown(next, signal);
}
