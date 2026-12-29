import { useComposeLeaveGuard } from "../compose-leave-guard";

import { textRunLeaveDiscardsInput, textRunNavigationDiscardsInput, type TextRunLocation } from "./navigation.js";

export function useTextRunLeaveGuard({ hasUnsavedWork, selectedGardenId, onSelectGarden, isNavigationLocked, isPlannedRunPush, onDiscard }: {
  readonly hasUnsavedWork: boolean;
  readonly selectedGardenId: string;
  readonly onSelectGarden: (gardenId: string) => void;
  readonly isNavigationLocked: () => boolean;
  readonly isPlannedRunPush: (current: TextRunLocation, next: TextRunLocation) => boolean;
  readonly onDiscard: () => void;
}) {
  return useComposeLeaveGuard({
    hasInput: hasUnsavedWork,
    selectedGardenId,
    onSelectGarden,
    discardsInput: textRunLeaveDiscardsInput(isPlannedRunPush, textRunNavigationDiscardsInput),
    isLocked: isNavigationLocked,
    onDiscard,
  });
}
