import type { TextFeatureId } from "@minori/contracts";

import type { TextRunState } from "../text-generation/hooks.js";
import { textRecovery, type TextRecovery } from "./table.js";

export function textStateRecovery(featureId: TextFeatureId, state: TextRunState): TextRecovery | null {
  if (state.kind === "acceptance_unknown") return textRecovery(featureId, state.situation);
  const sending = state.kind === "ready" ? state.submission : state;
  return sending?.kind === "submitting" && sending.delivery === "confirmation" ? textRecovery(featureId, "confirming") : null;
}
