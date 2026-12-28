import type { Core6FeatureId } from "@minori/contracts";
import { useRef, useState } from "react";

import { gardenGenerationStop, selectedGarden, selectedGenerationBlock, type GardenRecheck, type GardenState, type GenerationBlock } from "../garden-model";
import { useFocusOnChange } from "../platform/use-focus-on-change";
import { GenerationBlockClearedNotice, GenerationBlockNotice, type GenerationBlockRecheck } from "./block-notice";

export function GardenGenerationBlock({ gardenState, featureId, onRecheck }: {
  readonly gardenState: GardenState;
  readonly featureId: Core6FeatureId;
  readonly onRecheck: () => Promise<GardenRecheck>;
}) {
  const [recheck, setRecheck] = useState<GenerationBlockRecheck>("untried");
  const [checked, setChecked] = useState<GenerationBlock | null>(null);
  const clearedRef = useRef<HTMLParagraphElement>(null);
  const block = selectedGenerationBlock(gardenState, featureId);
  const cleared = recheck === "updated" && gardenGenerationStop(selectedGarden(gardenState), featureId) === null ? checked : null;
  useFocusOnChange(cleared !== null, () => clearedRef.current);

  async function check() {
    if (recheck === "checking") return;
    setRecheck("checking");
    setChecked(block);
    setRecheck(await onRecheck());
  }

  if (cleared !== null) return <GenerationBlockClearedNotice block={cleared} noticeRef={clearedRef} />;
  return block === null ? null : <GenerationBlockNotice block={block} recheck={recheck} onRecheck={() => void check()} />;
}
