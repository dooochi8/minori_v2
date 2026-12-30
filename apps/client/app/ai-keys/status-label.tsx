import type { ManagedAiKeyStatus } from "@minori/contracts";

import { AI_KEY_STATUS_LABELS } from "./copy";
import "./status-label.css";

export function AiKeyStatusLabel({ status, id }: { status: ManagedAiKeyStatus; id?: string }) {
  return <span id={id} className="ai-key-status" data-status={status}>{AI_KEY_STATUS_LABELS[status]}</span>;
}
