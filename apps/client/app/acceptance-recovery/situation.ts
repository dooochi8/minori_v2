import type { TextFeatureId } from "@minori/contracts";

import type { TextRunState } from "../text-generation/hooks";
import { textRecovery, type TextRecovery, type UnconfirmedReason } from "./table.js";

const reached = (state: { readonly unconfirmed?: UnconfirmedReason }) => state.unconfirmed ?? "unasked";

export function textUnconfirmedMessage(featureId: TextFeatureId, state: { readonly unconfirmed?: UnconfirmedReason }): string {
  return textRecovery(featureId, reached(state)).message;
}

export function textStateRecovery(featureId: TextFeatureId, state: TextRunState, bodyKept: boolean): TextRecovery | null {
  if (state.kind === "acceptance_unknown") return textRecovery(featureId, bodyKept ? reached(state) : "body_lost");
  const sending = state.kind === "ready" ? state.submission : state;
  return sending?.kind === "submitting" && sending.confirming === true ? textRecovery(featureId, "confirming") : null;
}
