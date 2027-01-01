import type { ImageGenerationState } from "../image-generation/model.js";
import { imageRecovery, type ImageRecovery } from "./table.js";

export function imageStateRecovery(state: ImageGenerationState, sourceRunId: string | null): ImageRecovery | null {
  switch (state.kind) {
    case "idle":
    case "submitting":
    case "loading":
    case "ready":
      return null;
    case "unknown":
      return imageRecovery(state.runId === null ? "acceptance_unknown" : "run_unread");
    case "unreadable":
      return imageRecovery("run_unreadable");
    case "failed":
      if (state.refusal.kind !== "conflict") return null;
      return imageRecovery(sourceRunId === null ? "acceptance_conflict" : "regeneration_conflict");
  }
}
