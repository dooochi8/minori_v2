import { useComposeLeaveGuard } from "../compose-leave-guard";
import { textRunNavigationDiscardsInput } from "../text-generation/navigation.js";

import type { LockableComposeLeaveDialogCopy } from "../compose-leave";

export const yourokuLeaveDialogCopy = {
  prefix: "youroku",
  navigationLead: "この編集画面から移動すると",
  discardedInput: "入力した学年・今年のエピソード・前年度記録と、保存前の編集",
  afterDiscard: "生成後の保存済み下書きは実行結果から開き直せます。保存が終わっているか確認してください。",
  lockedNotice: "保存などの操作が終わるまで移動をお待ちください。",
} as const satisfies LockableComposeLeaveDialogCopy;

export function useYourokuNavigationGuard({
  hasUnsavedWork,
  locked,
  canLeave,
  selectedGardenId,
  onSelectGarden,
  allowRunChange,
  onDiscard,
}: {
  readonly hasUnsavedWork: boolean;
  readonly locked: boolean;
  readonly canLeave: () => boolean;
  readonly onDiscard: () => void;
  readonly allowRunChange: (currentSearch: string, nextSearch: string, action: string) => boolean;
  readonly selectedGardenId: string;
  readonly onSelectGarden: (gardenId: string) => void;
}) {
  return useComposeLeaveGuard({
    hasInput: hasUnsavedWork,
    selectedGardenId,
    onSelectGarden,
    discardsInput: (current, next, historyAction) => (
      textRunNavigationDiscardsInput(current, next)
        && !(current.pathname === next.pathname && allowRunChange(current.search, next.search, historyAction))
    ),
    isLocked: () => locked,
    canLeave,
    onDiscard,
  });
}
