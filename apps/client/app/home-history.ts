import type { AiRunHistoryState, AiRunPageError } from "./ai-results/hooks.js";
import { canRetryHistory, historyErrorTitle } from "./ai-results/labels.js";
import type { AiRunHistoryPage } from "./ai-results/model.js";

export type HomeHistoryView =
  | Readonly<{ kind: "loading" }>
  | Readonly<{ kind: "error"; title: string; retry: boolean }>
  | Readonly<{ kind: "ready"; page: AiRunHistoryPage }>;

function errorView(reason: AiRunPageError): HomeHistoryView {
  switch (reason) {
    case "unauthorized":
    case "identity_mismatch":
      return { kind: "loading" };
    case "consent_required":
      return { kind: "error", title: historyErrorTitle(reason), retry: true };
    case "unavailable":
    case "invalid":
    case "not_found":
    case "forbidden":
    case "identity_unavailable":
      return { kind: "error", title: historyErrorTitle(reason), retry: canRetryHistory(reason) };
  }
}

export function homeHistoryView(state: AiRunHistoryState): HomeHistoryView {
  switch (state.kind) {
    case "loading": return { kind: "loading" };
    case "error": return errorView(state.reason);
    case "ready": return { kind: "ready", page: state.page };
  }
}
