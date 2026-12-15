import { useCallback, useState } from "react";
import { useBlocker, type BlockerFunction } from "react-router";

import { useBeforeUnloadPrompt } from "./platform/use-before-unload-prompt.js";
import { useModalDialog } from "./platform/use-modal-dialog.js";

export type ComposeLocation = Readonly<{ pathname: string; search: string }>;

export type ComposeLeaveDestination = "navigation" | "garden";

export type ComposeLeaveDialogCopy = {
  readonly classPrefix: string;
  readonly discardedInput: string;
};

export function useComposeLeaveGuard({
  hasInput,
  selectedGardenId,
  onSelectGarden,
  discardsInput,
}: {
  readonly hasInput: boolean;
  readonly selectedGardenId: string;
  readonly onSelectGarden: (gardenId: string) => void;
  readonly discardsInput: (current: ComposeLocation, next: ComposeLocation) => boolean;
}) {
  const [pendingGardenId, setPendingGardenId] = useState<string | null>(null);
  const shouldBlock = useCallback<BlockerFunction>(({ currentLocation, nextLocation }) => (
    hasInput && discardsInput(currentLocation, nextLocation)
  ), [hasInput, discardsInput]);
  const blocker = useBlocker(shouldBlock);

  useBeforeUnloadPrompt(hasInput);

  function chooseGarden(gardenId: string) {
    if (gardenId === selectedGardenId) return;
    if (hasInput) {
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
    if (blocker.state === "blocked") {
      setPendingGardenId(null);
      blocker.proceed();
    } else if (pendingGardenId !== null) {
      setPendingGardenId(null);
      onSelectGarden(pendingGardenId);
    }
  }

  const pending: ComposeLeaveDestination | null = blocker.state === "blocked" ? "navigation"
    : pendingGardenId !== null ? "garden" : null;

  return { chooseGarden, stay, leave, pending };
}

export function ComposeLeaveDialog({
  classPrefix,
  discardedInput,
  destination,
  onStay,
  onLeave,
}: ComposeLeaveDialogCopy & {
  readonly destination: ComposeLeaveDestination;
  readonly onStay: () => void;
  readonly onLeave: () => void;
}) {
  const { dialogRef, initialFocusRef: stayRef } = useModalDialog();
  const titleId = `${classPrefix}-leave-title`;
  const descriptionId = `${classPrefix}-leave-description`;

  return (
    <dialog
      ref={dialogRef}
      className={`${classPrefix}-leave-dialog`}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(event) => {
        event.preventDefault();
        onStay();
      }}
    >
      <h2 id={titleId}>入力内容を破棄しますか？</h2>
      <p id={descriptionId}>
        {destination === "garden" ? "園を切り替えると" : "この編集画面から移動すると"}、{discardedInput}が失われます。自動保存はされません。
      </p>
      <div className={`${classPrefix}-leave-dialog__actions`}>
        <button ref={stayRef} className={`${classPrefix}-leave-dialog__stay`} type="button" onClick={onStay}>
          編集を続ける
        </button>
        <button className={`${classPrefix}-leave-dialog__discard`} type="button" onClick={onLeave}>
          {destination === "garden" ? "破棄して園を切り替える" : "破棄して移動"}
        </button>
      </div>
    </dialog>
  );
}
