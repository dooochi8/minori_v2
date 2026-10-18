import { useCallback, useEffect, useRef, useState } from "react";
import { useBlocker, type BlockerFunction } from "react-router";

import { seisakuNavigationDiscardsInput } from "./model";

export function useSeisakuNavigationGuard({
  hasInput,
  selectedGardenId,
  onSelectGarden,
  isNavigationLocked,
  isPlannedRunPush,
  onDiscard,
}: {
  readonly hasInput: boolean;
  readonly selectedGardenId: string;
  readonly onSelectGarden: (gardenId: string) => void;
  readonly isNavigationLocked: () => boolean;
  readonly isPlannedRunPush: (current: { pathname: string; search: string }, next: { pathname: string; search: string }) => boolean;
  readonly onDiscard: () => void;
}) {
  const [pendingGardenId, setPendingGardenId] = useState<string | null>(null);
  const leavingGarden = useRef(false);
  const shouldBlock = useCallback<BlockerFunction>(({ currentLocation, nextLocation, historyAction }) => (
    !leavingGarden.current && !(historyAction === "PUSH" && isPlannedRunPush(currentLocation, nextLocation))
      && (hasInput || isNavigationLocked()) && seisakuNavigationDiscardsInput(currentLocation, nextLocation)
  ), [hasInput, isNavigationLocked, isPlannedRunPush]);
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
      if (isNavigationLocked()) return;
      setPendingGardenId(null);
      onDiscard();
      blocker.proceed();
    } else if (pendingGardenId !== null) {
      setPendingGardenId(null);
      leavingGarden.current = true;
      onDiscard();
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
  locked = false,
}: {
  readonly destination: "navigation" | "garden";
  readonly onStay: () => void;
  readonly onLeave: () => void;
  readonly locked?: boolean;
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
      {locked ? <p role="status">保存・復元などの操作が終わってから移動できます。</p> : null}
      <div className="seisaku-leave-dialog__actions">
        <button ref={stayRef} className="seisaku-leave-dialog__stay" type="button" onClick={onStay}>
          編集を続ける
        </button>
        <button className="seisaku-leave-dialog__discard" type="button" disabled={locked} onClick={onLeave}>
          {destination === "garden" ? "破棄して園を切り替える" : "破棄して移動"}
        </button>
      </div>
    </dialog>
  );
}
