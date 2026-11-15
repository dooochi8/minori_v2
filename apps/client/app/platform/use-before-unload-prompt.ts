import { useEffect } from "react";

function promptBeforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault();
  event.returnValue = "";
}

export function useBeforeUnloadPrompt(active: boolean): void {
  useEffect(() => {
    if (!active) return;
    window.addEventListener("beforeunload", promptBeforeUnload);
    return () => window.removeEventListener("beforeunload", promptBeforeUnload);
  }, [active]);
}
