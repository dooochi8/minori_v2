import { useEffect } from "react";

import { useLatest } from "./use-latest.js";

export function useFocusOnChange(
  key: unknown,
  resolveTarget: () => HTMLElement | null | undefined,
  { reveal }: { readonly reveal?: (target: HTMLElement) => Element | null } = {},
): void {
  const latest = useLatest({ resolveTarget, reveal });
  useEffect(() => {
    const target = latest.current.resolveTarget();
    if (!target) return;
    target.focus();
    latest.current.reveal?.(target)?.scrollIntoView({ block: "nearest" });
  }, [key, latest]);
}
