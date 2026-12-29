import { useEffect } from "react";

import { useLatest } from "./use-latest.js";

export function useRunWhen(active: boolean, run: () => void): void {
  const latest = useLatest(run);
  useEffect(() => {
    if (active) latest.current();
  }, [active, latest]);
}
