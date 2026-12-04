import { useState } from "react";

import { fetchFeatureAvailability, type FeatureAvailability } from "./feature-availability.js";
import { useKeyedSubscription } from "./platform/use-keyed-subscription.js";
import { useLatest } from "./platform/use-latest.js";

type FeatureRequest = Parameters<typeof fetchFeatureAvailability>[0];

export function useFeatureAvailability(options: {
  readonly enabled: boolean;
  readonly identityKey: string;
  readonly onUnauthorized: () => void;
  readonly request?: FeatureRequest;
}) {
  const [attempt, setAttempt] = useState(0);
  const scope = JSON.stringify([options.enabled, options.identityKey]);
  const [record, setRecord] = useState<{ scope: string; attempt: number; state: FeatureAvailability } | null>(null);
  const onUnauthorized = useLatest(options.onUnauthorized);
  const request = options.request ?? fetch;

  useKeyedSubscription(JSON.stringify([scope, attempt]), (signal) => {
    if (!options.enabled) return;
    void fetchFeatureAvailability(request, signal).then((result) => {
      if (signal.aborted) return;
      if (result.kind === "unauthorized") onUnauthorized.current();
      setRecord({ scope, attempt, state: result.kind === "unauthorized" ? { kind: "failed" } : result });
    }).catch(() => {});
  });

  const current = record?.scope === scope ? record : null;
  const state: FeatureAvailability = current?.state ?? { kind: "loading" };
  const retrying = current !== null && current.attempt !== attempt;
  return {
    state,
    retrying,
    refresh: () => { if (!retrying) setAttempt((value) => value + 1); },
  };
}
