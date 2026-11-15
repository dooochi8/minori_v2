import { useCallback, useState } from "react";
import { useBlocker, type BlockerFunction } from "react-router";

import { useBeforeUnloadPrompt } from "../platform/use-before-unload-prompt.js";
import { useModalDialog } from "../platform/use-modal-dialog.js";

import { nurieNavigationDiscardsInput } from "./model";

export function useNurieNavigationGuard({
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
    hasInput && nurieNavigationDiscardsInput(currentLocation, nextLocation)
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

export function NurieLeaveDialog({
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
      className="nurie-leave-dialog"
      aria-labelledby="nurie-leave-title"
      aria-describedby="nurie-leave-description"
      onCancel={(event) => {
        event.preventDefault();
        onStay();
      }}
    >
      <h2 id="nurie-leave-title">入力内容を破棄しますか？</h2>
      <p id="nurie-leave-description">
        {destination === "garden" ? "園を切り替えると" : "この編集画面から移動すると"}、入力したテーマと対象年齢が失われます。自動保存はされません。
      </p>
      <div className="nurie-leave-dialog__actions">
        <button ref={stayRef} className="nurie-leave-dialog__stay" type="button" onClick={onStay}>
          編集を続ける
        </button>
        <button className="nurie-leave-dialog__discard" type="button" onClick={onLeave}>
          {destination === "garden" ? "破棄して園を切り替える" : "破棄して移動"}
        </button>
      </div>
    </dialog>
  );
}
