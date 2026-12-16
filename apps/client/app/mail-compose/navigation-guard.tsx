import { useCallback, useRef, useState } from "react";
import { useBlocker, type BlockerFunction } from "react-router";

import { useBeforeUnloadPrompt } from "../platform/use-before-unload-prompt.js";
import type { LockableComposeLeaveDialogCopy } from "../compose-leave";

import { mailNavigationChangesTarget } from "./editor-handoff";
import { mailNavigationClearsResult, mailNavigationDiscardsInput } from "./model";

/** Mounted inside the identity/garden/source keyed editor, never above SessionEntry. */
export function useMailNavigationGuard({
  hasUnsavedWork,
  selectedGardenId,
  onSelectGarden,
  onNavigation,
  hasUnsavedDraft,
  operationPending,
  allowNavigation,
}: {
  readonly hasUnsavedWork: boolean;
  readonly selectedGardenId: string;
  readonly onSelectGarden: (gardenId: string) => void;
  readonly onNavigation?: BlockerFunction;
  readonly hasUnsavedDraft?: () => boolean;
  readonly operationPending?: () => boolean;
  readonly allowNavigation?: BlockerFunction;
}) {
  const [pendingGardenId, setPendingGardenId] = useState<string | null>(null);
  const approvedGardenReset = useRef(false);
  const shouldBlock = useCallback<BlockerFunction>(({ currentLocation, nextLocation, historyAction }) => {
    if (allowNavigation?.({ currentLocation, nextLocation, historyAction })) return false;
    onNavigation?.({ currentLocation, nextLocation, historyAction });
    if (approvedGardenReset.current && mailNavigationClearsResult(currentLocation, nextLocation)) {
      approvedGardenReset.current = false;
      return false;
    }
    return ((operationPending?.() || hasUnsavedDraft?.()) && mailNavigationChangesTarget(currentLocation, nextLocation)) ||
      (hasUnsavedWork && mailNavigationDiscardsInput(currentLocation, nextLocation, selectedGardenId));
  }, [hasUnsavedWork, selectedGardenId, onNavigation, hasUnsavedDraft, operationPending, allowNavigation]);
  const blocker = useBlocker(shouldBlock);

  useBeforeUnloadPrompt(hasUnsavedWork);

  function chooseGarden(gardenId: string) {
    if (operationPending?.()) return;
    if (gardenId === selectedGardenId) return;
    if (hasUnsavedWork) {
      setPendingGardenId(gardenId);
      return;
    }
    onSelectGarden(gardenId);
  }

  function stay() {
    setPendingGardenId(null);
    if (blocker.state === "blocked") blocker.reset();
  }

  function leave() {
    if (operationPending?.()) return;
    const historyNavigationSupersedesGardenChoice = blocker.state === "blocked";
    if (historyNavigationSupersedesGardenChoice) {
      setPendingGardenId(null);
      blocker.proceed();
    } else if (pendingGardenId !== null) {
      setPendingGardenId(null);
      approvedGardenReset.current = true;
      try { onSelectGarden(pendingGardenId); }
      finally { approvedGardenReset.current = false; }
    }
  }

  return {
    chooseGarden,
    stay,
    leave,
    pending: blocker.state === "blocked" ? "navigation" as const
      : pendingGardenId !== null ? "garden" as const : null,
  };
}

export const mailLeaveDialogCopy = {
  prefix: "mail",
  navigationLead: "この編集画面から移動すると",
  discardedInput: "入力材料と生成前の手動編集、保存が完了していない変更",
  afterDiscard: "生成後の下書きは、保存完了を確認してから移動してください。",
  lockedNotice: "下書きの処理が完了してから移動できます。",
} as const satisfies LockableComposeLeaveDialogCopy;
