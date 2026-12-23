import { useState } from "react";

import { advanceGenerationDone, GENERATION_DONE_IDLE, generationDoneShown, type GenerationSignal } from "./generation-done.js";

export function useGenerationDone(signal: GenerationSignal): boolean {
  const [tracker, setTracker] = useState(GENERATION_DONE_IDLE);
  const next = advanceGenerationDone(tracker, signal);
  if (next !== tracker) setTracker(next);
  return generationDoneShown(next, signal);
}
