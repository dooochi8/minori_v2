import { useEffect, useLayoutEffect } from "react";

import { useLatest } from "./use-latest.js";

export type Subscribe = (signal: AbortSignal) => void;

export function useKeyedSubscription(key: string, subscribe: Subscribe): void {
  const latest = useLatest(subscribe);
  useEffect(() => {
    const controller = new AbortController();
    latest.current(controller.signal);
    return () => controller.abort();
  }, [key, latest]);
}

export function useKeyedLayoutSubscription(key: string, subscribe: Subscribe): void {
  const latest = useLatest(subscribe);
  useLayoutEffect(() => {
    const controller = new AbortController();
    latest.current(controller.signal);
    return () => controller.abort();
  }, [key, latest]);
}
