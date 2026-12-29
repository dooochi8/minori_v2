import { useState } from "react";

import { fetchFeatureAvailability, type FeatureAvailability } from "./feature-availability.js";
import { useKeyedSubscription } from "./platform/use-keyed-subscription.js";
import { useLatest } from "./platform/use-latest.js";
import { apiFetch } from "./platform/api-fetch.js";

export function useFeatureAvailability(options: {
  readonly enabled: boolean;
  readonly identityKey: string;
  readonly onUnauthorized: () => void;
  readonly onConsentRequired: (() => void) | null;
}) {
  const [attempt, setAttempt] = useState(0);
  const scope = options.enabled ? options.identityKey : null;
  const [record, setRecord] = useState<{ scope: string; attempt: number; state: FeatureAvailability } | null>(null);
  const onUnauthorized = useLatest(options.onUnauthorized);
  const onConsentRequired = useLatest(options.onConsentRequired);

  useKeyedSubscription(JSON.stringify([scope, attempt]), (signal) => {
    if (scope === null) return;
    void fetchFeatureAvailability(apiFetch, signal).then((result) => {
      if (signal.aborted) return;
      if (result.kind === "unauthorized") onUnauthorized.current();
      else if (result.kind === "consent_required") onConsentRequired.current?.();
      setRecord({ scope, attempt, state: result.kind === "unauthorized" ? { kind: "failed" } : result });
    }).catch((error: unknown) => { if (!signal.aborted) throw error; });
  });

  const current = scope !== null && record?.scope === scope ? record : null;
  const state: FeatureAvailability = current?.state ?? { kind: "loading" };
  const retrying = current !== null && current.attempt !== attempt;
  return {
    state,
    retrying,
    refresh: () => { if (!retrying) setAttempt((value) => value + 1); },
  };
}
