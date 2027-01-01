import { useRef } from "react";

import { useFocusOnChange } from "../platform/use-focus-on-change.js";
import type { AcceptanceSteps } from "./use-release.js";

const moveAtOnce = (move: () => void) => move();

export function useStartOver({ ready, firstFieldId, startOver, keepInput = moveAtOnce }: Pick<AcceptanceSteps<never, unknown>, "startOver"> & {
  readonly ready: boolean;
  readonly firstFieldId: string;
  readonly keepInput?: (move: () => void) => void;
}): () => void {
  const awaitingField = useRef(false);
  useFocusOnChange(ready, () => {
    if (!ready || !awaitingField.current) return null;
    awaitingField.current = false;
    return document.getElementById(firstFieldId);
  });
  return () => {
    awaitingField.current = true;
    keepInput(startOver);
  };
}
