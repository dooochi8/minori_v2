import { useState } from "react";

import { fetchFeatureAvailability, type FeatureAvailability } from "./feature-availability";
import { useKeyedSubscription } from "./platform/use-keyed-subscription.js";
import { useLatest } from "./platform/use-latest.js";

export function useFeatureAvailability(options: {
  readonly enabled: boolean;
  readonly identityKey: string;
  readonly onUnauthorized: () => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify([options.enabled, options.identityKey, attempt]);
  const [record, setRecord] = useState<{ key: string; state: FeatureAvailability } | null>(null);
  const onUnauthorized = useLatest(options.onUnauthorized);

  useKeyedSubscription(key, (signal) => {
    if (!options.enabled) return;
    void fetchFeatureAvailability(fetch, signal).then((result) => {
      if (signal.aborted) return;
      if (result.kind === "unauthorized") {
        onUnauthorized.current();
        setRecord({ key, state: { kind: "failed" } });
        return;
      }
      setRecord({ key, state: result });
    }).catch(() => {});
  });

  const state: FeatureAvailability = record?.key === key ? record.state : { kind: "loading" };
  return { state, refresh: () => setAttempt((value) => value + 1) };
}
