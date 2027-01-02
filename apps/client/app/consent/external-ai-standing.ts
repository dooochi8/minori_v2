import { createContext, useContext } from "react";

export type ExternalAiConsentStanding = "loading" | "unavailable" | "needed" | "reload_needed" | "granted";

export const ExternalAiConsentStandingContext = createContext<ExternalAiConsentStanding | null>(null);

export function useExternalAiConsentStanding(): ExternalAiConsentStanding {
  const standing = useContext(ExternalAiConsentStandingContext);
  if (standing === null) throw new Error("EXTERNAL_AI_CONSENT_GATE_MISSING");
  return standing;
}
