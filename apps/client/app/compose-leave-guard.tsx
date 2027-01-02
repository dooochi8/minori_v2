import { AnimatePresence, MotionConfig, motion, useIsPresent, useReducedMotion } from "motion/react";
import { useRef, useState } from "react";
import { useBlocker, type Location, type NavigationType } from "react-router";

import { useBeforeUnloadPrompt } from "./platform/use-before-unload-prompt.js";
import { useModalDialog } from "./platform/use-modal-dialog.js";
import { EASE_OUT, MOTION_CLOSE_SECONDS } from "./motion-tokens.js";
import "./compose-dialog.css";

import type { ComposeLeaveDestination, ComposeLeaveDialogCopy, LockableComposeLeaveDialogCopy } from "./compose-leave";

const neverLocked = () => false;
const discardNothing = () => undefined;

export function useComposeLeaveGuard({
  hasInput,
  selectedGardenId,
  onSelectGarden,
  discardsInput,
  isLocked = neverLocked,
  canLeave = () => !isLocked(),
  onDiscard = discardNothing,
}: {
  readonly hasInput: boolean;
  readonly selectedGardenId: string;
  readonly onSelectGarden: (gardenId: string) => void;
  readonly discardsInput: (current: Location, next: Location, historyAction: NavigationType) => boolean;
  readonly isLocked?: () => boolean;
  readonly canLeave?: () => boolean;
  readonly onDiscard?: () => void;
}) {
  const [pendingGardenId, setPendingGardenId] = useState<string | null>(null);
  const movingFreely = useRef(false);
  const blocker = useBlocker(({ currentLocation, nextLocation, historyAction }) => (
    !movingFreely.current && (hasInput || isLocked()) && discardsInput(currentLocation, nextLocation, historyAction)
  ));

  useBeforeUnloadPrompt(hasInput);

  function keepInput(move: () => void) {
    movingFreely.current = true;
    try {
      move();
    } finally {
      movingFreely.current = false;
    }
  }

  const switchGarden = (gardenId: string) => keepInput(() => onSelectGarden(gardenId));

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

  return { chooseGarden, keepInput, stay, leave, pending };
}

type ComposeLeaveDialogLock =
  | { readonly lockedNotice?: never; readonly locked?: never }
  | { readonly lockedNotice: LockableComposeLeaveDialogCopy["lockedNotice"]; readonly locked: boolean };

type ComposeLeaveDialogProps = ComposeLeaveDialogCopy & ComposeLeaveDialogLock & {
  readonly destination: ComposeLeaveDestination | null;
  readonly onStay: () => void;
  readonly onLeave: () => void;
};

const CLOSE_TRANSITION = { duration: MOTION_CLOSE_SECONDS, ease: EASE_OUT };
const OPEN = { opacity: 1, y: 0, scale: 1 };
const SINKING = { opacity: 0, y: 8, scale: 0.98 };
const FADING = { opacity: 0 };

export function ComposeLeaveDialog({ destination, ...props }: ComposeLeaveDialogProps) {
  return (
    <MotionConfig reducedMotion="user" transition={CLOSE_TRANSITION}>
      <AnimatePresence>
        {destination !== null ? <OpenComposeLeaveDialog key="leave" destination={destination} {...props} /> : null}
      </AnimatePresence>
    </MotionConfig>
  );
}

function OpenComposeLeaveDialog({
  prefix,
  navigationLead,
  discardedInput,
  afterDiscard,
  lockedNotice,
  locked = false,
  destination,
  onStay,
  onLeave,
}: ComposeLeaveDialogProps & { readonly destination: ComposeLeaveDestination }) {
  const { dialogRef, initialFocusRef: stayRef } = useModalDialog();
  const present = useIsPresent();
  const reducedMotion = useReducedMotion();
  const whilePresent = (action: () => void) => () => {
    if (present) action();
  };
  const titleId = `${prefix}-leave-title`;
  const descriptionId = `${prefix}-leave-description`;

  return (
    <motion.dialog
      ref={dialogRef}
      className="compose-dialog"
      data-closing={present ? undefined : ""}
      initial={false}
      animate={OPEN}
      exit={reducedMotion ? FADING : SINKING}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(event) => {
        event.preventDefault();
        whilePresent(onStay)();
      }}
    >
      <h2 id={titleId}>入力内容を破棄しますか？</h2>
      <p id={descriptionId}>
        {destination === "garden" ? "園を切り替えると" : navigationLead}、{discardedInput}が失われます。{afterDiscard}
      </p>
      {locked ? <p role="status">{lockedNotice}</p> : null}
      <div className="compose-dialog__actions">
        <button ref={stayRef} className="compose-dialog__stay" type="button" onClick={whilePresent(onStay)}>
          編集を続ける
        </button>
        <button className="compose-dialog__discard" type="button" disabled={locked} onClick={whilePresent(onLeave)}>
          {destination === "garden" ? "破棄して園を切り替える" : "破棄して移動"}
        </button>
      </div>
    </motion.dialog>
  );
}
