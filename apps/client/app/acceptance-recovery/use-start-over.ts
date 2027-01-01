import { useRef } from "react";

import { useFocusOnChange } from "../platform/use-focus-on-change.js";
import type { AcceptanceSteps } from "./use-release.js";

const moveAtOnce = (move: () => void) => move();

export function useStartOver({ ready, firstFieldId, startOver, keepInput = moveAtOnce }: Pick<AcceptanceSteps<never, unknown>, "startOver"> & {
  readonly ready: boolean;
  readonly firstFieldId: string;
  readonly keepInput?: (move: () => void) => void;
}): () => void {
  const nextFieldId = useRef<string | null>(null);
  useFocusOnChange(ready, () => {
    if (!ready || nextFieldId.current === null) return null;
    const field = document.getElementById(nextFieldId.current);
    nextFieldId.current = null;
    return field;
  });
  return () => {
    nextFieldId.current = firstFieldId;
    keepInput(startOver);
  };
}
