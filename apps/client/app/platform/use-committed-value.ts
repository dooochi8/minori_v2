import { useLayoutEffect, useRef, type RefObject } from "react";

export function useCommittedValue<T>(value: T): Readonly<RefObject<T | null>> {
  const committed = useRef<T | null>(null);
  useLayoutEffect(() => {
    committed.current = value;
  });
  useLayoutEffect(() => () => { committed.current = null; }, []);
  return committed;
}
