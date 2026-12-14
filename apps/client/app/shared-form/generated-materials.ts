import { useState } from "react";

type Materials = Readonly<Record<string, string>>;

export interface GeneratedFrom<T extends Materials> {
  readonly runId: string;
  readonly materials: T;
}

export function materialsDifferFromSavedDraft<T extends Materials>(current: T, generatedFrom: GeneratedFrom<T> | null, savedDraftRunId: string | null): boolean {
  const entries = Object.entries(current);
  if (entries.every(([, value]) => value.length === 0)) return false;
  return generatedFrom === null || generatedFrom.runId !== savedDraftRunId || entries.some(([key, value]) => value !== generatedFrom.materials[key]);
}

export function manualValueInDraft(value: string, inherited: boolean, previouslyInDraft: string | undefined): string {
  return inherited || value === previouslyInDraft ? value : "";
}

export function useGeneratedMaterials<T extends Materials>(current: T) {
  const [generatedFrom, setGeneratedFrom] = useState<GeneratedFrom<T> | null>(null);
  return {
    previous: generatedFrom?.materials ?? null,
    recordGeneratedFrom: (runId: string, materials: T) => setGeneratedFrom({ runId, materials }),
    differFromSavedDraft: (savedDraftRunId: string | null) => materialsDifferFromSavedDraft(current, generatedFrom, savedDraftRunId),
  };
}
