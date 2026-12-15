import { useCallback, useRef, useState } from "react";
import { useBlocker, type BlockerFunction, type Location } from "react-router";

import { useBeforeUnloadPrompt } from "./platform/use-before-unload-prompt.js";
import { useModalDialog } from "./platform/use-modal-dialog.js";

import type { ComposeLeaveDestination, ComposeLeaveDialogCopy, LockableComposeLeaveDialogCopy } from "./compose-leave";

type ComposeHistoryAction = Parameters<BlockerFunction>[0]["historyAction"];

const neverLocked = () => false;
const alwaysLeavable = () => true;
const discardNothing = () => undefined;

export function useComposeLeaveGuard({
  hasInput,
  selectedGardenId,
  onSelectGarden,
  discardsInput,
  isLocked = neverLocked,
  canLeave = alwaysLeavable,
  onDiscard = discardNothing,
}: {
  readonly hasInput: boolean;
  readonly selectedGardenId: string;
  readonly onSelectGarden: (gardenId: string) => void;
  readonly discardsInput: (current: Location, next: Location, historyAction: ComposeHistoryAction) => boolean;
  readonly isLocked?: () => boolean;
  readonly canLeave?: () => boolean;
  readonly onDiscard?: () => void;
}) {
  const [pendingGardenId, setPendingGardenId] = useState<string | null>(null);
  const switchingGarden = useRef(false);
  const shouldBlock = useCallback<BlockerFunction>(({ currentLocation, nextLocation, historyAction }) => (
    !switchingGarden.current && (hasInput || isLocked()) && discardsInput(currentLocation, nextLocation, historyAction)
  ), [hasInput, isLocked, discardsInput]);
  const blocker = useBlocker(shouldBlock);

  useBeforeUnloadPrompt(hasInput);

  function switchGarden(gardenId: string) {
    switchingGarden.current = true;
    onSelectGarden(gardenId);
  }

  function chooseGarden(gardenId: string) {
    if (gardenId === selectedGardenId) return;
    if (hasInput || !canLeave()) {
      setPendingGardenId(gardenId);
      return;
    }
    switchGarden(gardenId);
  }

  function stay() {
    setPendingGardenId(null);
    if (blocker.state === "blocked") blocker.reset();
  }

  function leave() {
    if (!canLeave()) return;
    if (blocker.state === "blocked") {
      setPendingGardenId(null);
      onDiscard();
      blocker.proceed();
    } else if (pendingGardenId !== null) {
      setPendingGardenId(null);
      onDiscard();
      switchGarden(pendingGardenId);
    }
  }

  const pending: ComposeLeaveDestination | null = blocker.state === "blocked" ? "navigation"
    : pendingGardenId !== null ? "garden" : null;

  return { chooseGarden, stay, leave, pending };
}

type ComposeLeaveDialogProps = ComposeLeaveDialogCopy & {
  readonly destination: ComposeLeaveDestination;
  readonly onStay: () => void;
  readonly onLeave: () => void;
} & ({ readonly lockedNotice?: never; readonly locked?: never } | (LockableComposeLeaveDialogCopy & { readonly locked: boolean }));

export function ComposeLeaveDialog({
  prefix,
  navigationLead,
  discardedInput,
  afterDiscard,
  lockedNotice,
  locked = false,
  destination,
  onStay,
  onLeave,
}: ComposeLeaveDialogProps) {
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
        {destination === "garden" ? "園を切り替えると" : navigationLead}、{discardedInput}が失われます。{afterDiscard}
      </p>
      {locked ? <p role="status">{lockedNotice}</p> : null}
      <div className={`${prefix}-leave-dialog__actions`}>
        <button ref={stayRef} className={`${prefix}-leave-dialog__stay`} type="button" onClick={onStay}>
          編集を続ける
        </button>
        <button className={`${prefix}-leave-dialog__discard`} type="button" disabled={locked} onClick={onLeave}>
          {destination === "garden" ? "破棄して園を切り替える" : "破棄して移動"}
        </button>
      </div>
    </dialog>
  );
}
