import type { TextFeatureId } from "@minori/contracts";
import { useRef, useState, type RefObject } from "react";

import { focusIsOutside, useFocusOnChange } from "../platform/use-focus-on-change.js";
import { textRecovery, type RecoveryFocus, type TextRecovery } from "./table.js";

export interface AcceptanceSteps<Options, Result> {
  readonly confirmUnknown: (options?: Options) => Promise<Result>;
  readonly discardUnknown: () => boolean;
  readonly startOver: () => void;
}

interface ReleasableGeneration extends Pick<AcceptanceSteps<never, unknown>, "discardUnknown"> {
  readonly state: object;
  readonly recovery: TextRecovery | null;
}

interface SharedFocusTargets {
  readonly titleRef?: RefObject<HTMLHeadingElement | null>;
  readonly noticeRef?: RefObject<HTMLElement | null>;
}

export interface ReleaseConfirmation {
  readonly asking: boolean;
  readonly failed: boolean;
  readonly stay: () => void;
  readonly release: () => boolean;
}

export interface AcceptanceRelease {
  readonly messageRef: RefObject<HTMLParagraphElement | null>;
  readonly generateTitleRef: RefObject<HTMLHeadingElement | null>;
  readonly ask: () => void;
  readonly confirmation: ReleaseConfirmation;
}

export function useAcceptanceRelease(featureId: TextFeatureId, generation: ReleasableGeneration, shared: SharedFocusTargets = {}): AcceptanceRelease {
  const { recovery } = generation;
  const messageRef = useRef<HTMLParagraphElement>(null);
  const ownTitleRef = useRef<HTMLHeadingElement>(null);
  const generateTitleRef = shared.titleRef ?? ownTitleRef;
  const [requested, setRequested] = useState<object | null>(null);
  const [failed, setFailed] = useState(false);
  const [released, setReleased] = useState<symbol | null>(null);
  const releasable = recovery?.operations.includes("release") === true;

  const focusTargets = {
    message: () => focusIsOutside(messageRef.current?.closest("section")) ? null : messageRef.current,
    notice: () => shared.noticeRef?.current ?? null,
    generate_heading: () => generateTitleRef.current,
  } as const satisfies Record<RecoveryFocus, () => HTMLElement | null>;
  const resolveFocus = (shown: TextRecovery | null) => shown === null || shown.focus === null ? null : focusTargets[shown.focus]();
  useFocusOnChange(recovery === null ? null : generation.state, () => resolveFocus(recovery));
  useFocusOnChange(released, () => resolveFocus(released === null ? null : textRecovery(featureId, "released")));

  return {
    messageRef,
    generateTitleRef,
    ask: () => { setFailed(false); setRequested(generation.state); },
    confirmation: {
      asking: releasable && requested === generation.state,
      failed,
      stay: () => setRequested(null),
      release: () => {
        if (!releasable) return false;
        if (!generation.discardUnknown()) {
          setFailed(true);
          return false;
        }
        setReleased(Symbol("released"));
        return true;
      },
    },
  };
}
