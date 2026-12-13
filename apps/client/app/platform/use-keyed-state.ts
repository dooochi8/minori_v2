import { useCallback, useRef, useState } from "react";

interface KeyedRecord<T> {
  readonly key: string;
  readonly state: T;
}

export function useKeyedState<T>(key: string, initial: T) {
  const [record, setRecord] = useState<KeyedRecord<T> | null>(null);
  const recordRef = useRef<KeyedRecord<T> | null>(null);
  const publish = useCallback((recordKey: string, state: T) => {
    const next = { key: recordKey, state };
    recordRef.current = next;
    setRecord(next);
  }, []);
  const read = useCallback((recordKey: string): T | null => (
    recordRef.current?.key === recordKey ? recordRef.current.state : null
  ), []);
  return { state: record?.key === key ? record.state : initial, publish, read };
}
