import { useEffect } from "react";

import { useLatest } from "./use-latest.js";

export function useFocusOnChange(key: unknown, resolveTarget: () => HTMLElement | null | undefined): void {
  const latest = useLatest(resolveTarget);
  useEffect(() => {
    latest.current()?.focus();
  }, [key, latest]);
}
