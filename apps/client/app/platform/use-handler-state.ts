import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from "react";

export interface HandlerState<T> {
  readonly value: T;
  readonly latest: Readonly<RefObject<T>>;
  readonly set: (next: T) => void;
  readonly adjustDuringRender: (next: T) => void;
}

export function useHandlerState<T>(initial: T): HandlerState<T> {
  const [value, setValue] = useState(initial);
  const latest = useRef(value);
  useLayoutEffect(() => {
    latest.current = value;
  });
  const set = useCallback((next: T) => {
    latest.current = next;
    setValue(() => next);
  }, []);
  const adjustDuringRender = useCallback((next: T) => {
    setValue(() => next);
  }, []);
  return { value, latest, set, adjustDuringRender };
}
