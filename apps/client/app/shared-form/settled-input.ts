import { useState } from "react";

export interface SettledInput {
  readonly runId: string;
  readonly values: readonly string[];
}

export function inputAwaitsSave(values: readonly string[], settled: SettledInput | null, savedDraftRunId: string | null): boolean {
  if (values.every((value) => value.length === 0)) return false;
  return settled === null || settled.runId !== savedDraftRunId || values.some((value, index) => value !== settled.values[index]);
}

export function useSettledInput(values: readonly string[]) {
  const [settled, setSettled] = useState<SettledInput | null>(null);
  return {
    settle: (runId: string, settledValues: readonly string[] = values) => setSettled({ runId, values: settledValues }),
    awaitsSave: (savedDraftRunId: string | null) => inputAwaitsSave(values, settled, savedDraftRunId),
  };
}
