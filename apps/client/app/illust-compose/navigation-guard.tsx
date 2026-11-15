import { useCallback, useState } from "react";
import { useBlocker, type BlockerFunction } from "react-router";

import { useBeforeUnloadPrompt } from "../platform/use-before-unload-prompt.js";
import { useModalDialog } from "../platform/use-modal-dialog.js";

import { illustNavigationDiscardsInput } from "./model";

export function useIllustNavigationGuard({
  hasInput,
  selectedGardenId,
  onSelectGarden,
}: {
  readonly hasInput: boolean;
  readonly selectedGardenId: string;
  readonly onSelectGarden: (gardenId: string) => void;
}) {
  const [pendingGardenId, setPendingGardenId] = useState<string | null>(null);
  const shouldBlock = useCallback<BlockerFunction>(({ currentLocation, nextLocation }) => (
    hasInput && illustNavigationDiscardsInput(currentLocation, nextLocation)
  ), [hasInput]);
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

  return {
    chooseGarden,
    stay,
    leave,
    pending: blocker.state === "blocked" ? "navigation" as const
      : pendingGardenId !== null ? "garden" as const : null,
  };
}

export function IllustLeaveDialog({
  destination,
  onStay,
  onLeave,
}: {
  readonly destination: "navigation" | "garden";
  readonly onStay: () => void;
  readonly onLeave: () => void;
}) {
  const { dialogRef, initialFocusRef: stayRef } = useModalDialog();

  return (
    <dialog
      ref={dialogRef}
      className="illust-leave-dialog"
      aria-labelledby="illust-leave-title"
      aria-describedby="illust-leave-description"
      onCancel={(event) => {
        event.preventDefault();
        onStay();
      }}
    >
      <h2 id="illust-leave-title">入力内容を破棄しますか？</h2>
      <p id="illust-leave-description">
        {destination === "garden" ? "園を切り替えると" : "この編集画面から移動すると"}、入力した内容と画風が失われます。自動保存はされません。
      </p>
      <div className="illust-leave-dialog__actions">
        <button ref={stayRef} className="illust-leave-dialog__stay" type="button" onClick={onStay}>
          編集を続ける
        </button>
        <button className="illust-leave-dialog__discard" type="button" onClick={onLeave}>
          {destination === "garden" ? "破棄して園を切り替える" : "破棄して移動"}
        </button>
      </div>
    </dialog>
  );
}
