import { parseRunInputRecord, type RunInputRecord } from "@minori/contracts";

import { liveConversationRow } from "../retention/visibility.js";

function storedFeatureInput(inputJson: string): unknown {
  let stored: unknown;
  try {
    stored = JSON.parse(inputJson);
  } catch {
    return null;
  }
  return typeof stored === "object" && stored !== null && "input" in stored ? stored.input : null;
}

export function ownLiveInputJson(nowParameter: string): string {
  return `SELECT input.input_json FROM ai_run_inputs AS input WHERE input.run_id = run.id AND input.organization_id = run.organization_id AND input.user_id = run.user_id AND ${liveConversationRow("input", nowParameter)}`;
}

export function decodeStoredInput(inputJson: string | null): RunInputRecord | null {
  return inputJson === null ? null : parseRunInputRecord(storedFeatureInput(inputJson));
}
