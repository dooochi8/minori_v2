import { useState } from "react";

import { EASE_OUT, MOTION_BASE_SECONDS } from "./motion-tokens";

export const ARRIVING_ROW = {
  initial: { opacity: 0, y: 12 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: MOTION_BASE_SECONDS, ease: EASE_OUT },
} as const;

export function useArrivals(keys: readonly string[]): (key: string) => boolean {
  const [present] = useState(() => new Set(keys));
  return (key) => !present.has(key);
}
