import { useState } from "react";

import { useKeyedSubscription } from "./use-keyed-subscription.js";

export type ReloadableState<T> = T | Readonly<{ kind: "loading" }>;

const LOADING = { kind: "loading" } as const;

type Keyed<T> = Readonly<{ key: string; value: ReloadableState<T> }>;

export function useReloadableResource<T>(key: string, load: (signal: AbortSignal) => Promise<T>, onError: () => T) {
  const [attempt, setAttempt] = useState(0);
  const subscriptionKey = `${key}:${attempt}`;
  const [keyed, setKeyed] = useState<Keyed<T>>({ key: subscriptionKey, value: LOADING });
  useKeyedSubscription(subscriptionKey, (signal) => {
    void load(signal).catch(onError).then((result) => {
      if (!signal.aborted) setKeyed({ key: subscriptionKey, value: result });
    });
  });
  const state: ReloadableState<T> = keyed.key === subscriptionKey ? keyed.value : LOADING;
  return {
    state,
    replace: (value: T) => setKeyed({ key: subscriptionKey, value }),
    reload: () => setAttempt((value) => value + 1),
  };
}
