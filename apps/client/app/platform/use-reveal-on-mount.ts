import { useEffect, useRef, useState, type RefObject } from "react";

export function useRevealOnMount<T extends Element>(enabled: boolean): RefObject<T | null> {
  const target = useRef<T>(null);
  const [reveal] = useState(enabled);
  useEffect(() => {
    if (reveal) target.current?.scrollIntoView({ block: "nearest" });
  }, [reveal]);
  return target;
}
