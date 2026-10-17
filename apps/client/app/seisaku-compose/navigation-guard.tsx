import { useCallback, useEffect, useRef, useState } from "react";
import { useBlocker, type BlockerFunction } from "react-router";

import { seisakuNavigationDiscardsInput } from "./model";

export function useSeisakuNavigationGuard({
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
    hasInput && seisakuNavigationDiscardsInput(currentLocation, nextLocation)
  ), [hasInput]);
  const blocker = useBlocker(shouldBlock);

  useEffect(() => {
    if (!hasInput) return;
    function beforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [hasInput]);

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

export function SeisakuLeaveDialog({
  destination,
  onStay,
  onLeave,
}: {
  readonly destination: "navigation" | "garden";
  readonly onStay: () => void;
  readonly onLeave: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const stayRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousFocus = document.activeElement;
    dialog.showModal();
    stayRef.current?.focus();
    return () => {
      if (dialog.open) dialog.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="seisaku-leave-dialog"
      aria-labelledby="seisaku-leave-title"
      aria-describedby="seisaku-leave-description"
      onCancel={(event) => {
        event.preventDefault();
        onStay();
      }}
    >
      <h2 id="seisaku-leave-title">入力内容を破棄しますか？</h2>
      <p id="seisaku-leave-description">
        {destination === "garden" ? "園を切り替えると" : "この編集画面から移動すると"}、入力した素材・年齢・季節と未保存の編集が失われます。生成後の下書きは、保存済みと表示された内容まで残ります。必要な変更が保存されたことを確認してください。
      </p>
      <div className="seisaku-leave-dialog__actions">
        <button ref={stayRef} className="seisaku-leave-dialog__stay" type="button" onClick={onStay}>
          編集を続ける
        </button>
        <button className="seisaku-leave-dialog__discard" type="button" onClick={onLeave}>
          {destination === "garden" ? "破棄して園を切り替える" : "破棄して移動"}
        </button>
      </div>
    </dialog>
  );
}
