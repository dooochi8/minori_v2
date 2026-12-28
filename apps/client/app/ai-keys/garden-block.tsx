import type { Core6FeatureId } from "@minori/contracts";
import { useRef, useState } from "react";

import { gardenFeatureStop, selectedAiKeyBlock, selectedGarden, type GardenRecheck, type GardenState } from "../garden-model";
import { useFocusOnChange } from "../platform/use-focus-on-change";
import { AiKeyBlockClearedNotice, AiKeyBlockNotice, type AiKeyRecheck } from "./block-notice";

export function GardenAiKeyBlock({ gardenState, featureId, onRecheck }: {
  readonly gardenState: GardenState;
  readonly featureId: Core6FeatureId;
  readonly onRecheck: () => Promise<GardenRecheck>;
}) {
  const [recheck, setRecheck] = useState<AiKeyRecheck>("untried");
  const clearedRef = useRef<HTMLParagraphElement>(null);
  const block = selectedAiKeyBlock(gardenState, featureId);
  const cleared = recheck === "updated" && gardenFeatureStop(selectedGarden(gardenState), featureId) === null;
  useFocusOnChange(cleared, () => clearedRef.current);

  async function check() {
    if (recheck === "checking") return;
    setRecheck("checking");
    setRecheck(await onRecheck());
  }

  if (cleared) return <AiKeyBlockClearedNotice noticeRef={clearedRef} />;
  return block === null ? null : <AiKeyBlockNotice block={block} recheck={recheck} onRecheck={() => void check()} />;
}
