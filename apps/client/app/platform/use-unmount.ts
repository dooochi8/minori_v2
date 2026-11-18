import { useEffect } from "react";

import { useLatest } from "./use-latest.js";

export function useUnmount(cleanup: () => void): void {
  const latest = useLatest(cleanup);
  useEffect(() => () => latest.current(), [latest]);
}
