import { useComposeLeaveGuard } from "../compose-leave-guard";
import { textRunNavigationDiscardsInput, type TextRunLocation } from "../text-generation/navigation.js";

import type { ComposeLeaveDialogCopy } from "../compose-leave";

export const gekiLeaveDialogCopy = {
  prefix: "geki",
  navigationLead: "この画面から移動すると",
  discardedInput: "入力した条件と台本の編集",
  afterDiscard: "劇脚本の下書きはまだ保存されません。必要な内容はコピーしてから移動してください。",
} as const satisfies ComposeLeaveDialogCopy;

export function useGekiNavigationGuard({
  hasInput,
  selectedGardenId,
  onSelectGarden,
  isPlannedRunPush,
  onDiscard,
}: {
  readonly hasInput: boolean;
  readonly selectedGardenId: string;
  readonly onSelectGarden: (gardenId: string) => void;
  readonly isPlannedRunPush: (current: TextRunLocation, next: TextRunLocation) => boolean;
  readonly onDiscard: () => void;
}) {
  return useComposeLeaveGuard({
    hasInput,
    selectedGardenId,
    onSelectGarden,
    discardsInput: (current, next, historyAction) => (
      !(historyAction === "PUSH" && isPlannedRunPush(current, next)) && textRunNavigationDiscardsInput(current, next)
    ),
    onDiscard,
  });
}
