import { AI_RESULT_DISCLAIMER } from "@minori/contracts";

import "./ai-result-disclaimer.css";

export function AiResultDisclaimer() {
  return <p className="ai-disclaimer">{AI_RESULT_DISCLAIMER}</p>;
}
