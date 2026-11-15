import { useEffect, useState } from "react";

export interface AbortScope {
  readonly current: () => AbortController | null;
  readonly renew: () => AbortController;
  readonly abort: () => void;
  readonly release: (controller: AbortController) => void;
}

export function createAbortScope(): AbortScope {
  let controller: AbortController | null = null;
  return {
    current: () => controller,
    renew() {
      controller?.abort();
      controller = new AbortController();
      return controller;
    },
    abort() {
      controller?.abort();
      controller = null;
    },
    release(finished) {
      if (controller === finished) controller = null;
    },
  };
}

export function useKeyedAbortScope(key: string): AbortScope {
  const [scope] = useState(createAbortScope);
  useEffect(() => () => scope.abort(), [scope, key]);
  return scope;
}

export function useAbortScope(): AbortScope {
  return useKeyedAbortScope("");
}
