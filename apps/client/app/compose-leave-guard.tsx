import { useCallback, useState } from "react";
import { useBlocker, type BlockerFunction, type Location } from "react-router";

import { useBeforeUnloadPrompt } from "./platform/use-before-unload-prompt.js";
import { useModalDialog } from "./platform/use-modal-dialog.js";

import type { ComposeLeaveDestination, ComposeLeaveDialogCopy } from "./compose-leave";

export function useComposeLeaveGuard({
  hasInput,
  selectedGardenId,
  onSelectGarden,
  discardsInput,
}: {
  readonly hasInput: boolean;
  readonly selectedGardenId: string;
  readonly onSelectGarden: (gardenId: string) => void;
  readonly discardsInput: (current: Location, next: Location) => boolean;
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
  prefix,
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
  const titleId = `${prefix}-leave-title`;
  const descriptionId = `${prefix}-leave-description`;

  return (
    <dialog
      ref={dialogRef}
      className={`${prefix}-leave-dialog`}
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
      <div className={`${prefix}-leave-dialog__actions`}>
        <button ref={stayRef} className={`${prefix}-leave-dialog__stay`} type="button" onClick={onStay}>
          編集を続ける
        </button>
        <button className={`${prefix}-leave-dialog__discard`} type="button" onClick={onLeave}>
          {destination === "garden" ? "破棄して園を切り替える" : "破棄して移動"}
        </button>
      </div>
    </dialog>
  );
}
