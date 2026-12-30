import { useEffect } from "react";

import { useLatest } from "./use-latest.js";

export function useFocusOnChange(
  key: unknown,
  resolveTarget: () => HTMLElement | null | undefined,
  { reveal }: { readonly reveal?: (target: HTMLElement) => readonly Element[] } = {},
): void {
  const latest = useLatest({ resolveTarget, reveal });
  useEffect(() => {
    const target = latest.current.resolveTarget();
    if (!target) return;
    target.focus();
    for (const element of latest.current.reveal?.(target) ?? []) element.scrollIntoView({ block: "nearest" });
  }, [key, latest]);
}
