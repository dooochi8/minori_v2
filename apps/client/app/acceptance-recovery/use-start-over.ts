import { useState } from "react";

import { useFocusOnChange } from "../platform/use-focus-on-change.js";

export function useStartOver({ ready, firstFieldId, startOver }: {
  readonly ready: boolean;
  readonly firstFieldId: string;
  readonly startOver: () => void;
}): () => void {
  const [started, setStarted] = useState<symbol | null>(null);
  useFocusOnChange(ready ? started : null, () => ready && started !== null ? document.getElementById(firstFieldId) : null);
  return () => {
    setStarted(Symbol("started"));
    startOver();
  };
}
