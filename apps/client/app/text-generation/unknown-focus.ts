import { useRef, useState, type RefObject } from "react";

import { focusIsOutside, useFocusOnChange } from "../platform/use-focus-on-change.js";
import type { TextRunState } from "./hooks.js";

export interface TextUnknownFocus {
  readonly messageRef: RefObject<HTMLParagraphElement | null>;
  readonly generateTitleRef: RefObject<HTMLHeadingElement | null>;
  readonly focusReleased: () => void;
}

export function useTextUnknownFocus(state: TextRunState): TextUnknownFocus {
  const messageRef = useRef<HTMLParagraphElement>(null);
  const generateTitleRef = useRef<HTMLHeadingElement>(null);
  const [released, setReleased] = useState<symbol | null>(null);
  const unconfirmed = state.kind === "acceptance_unknown" && state.unconfirmed !== undefined ? state : null;
  useFocusOnChange(unconfirmed, () => unconfirmed === null || focusIsOutside(messageRef.current?.closest("section")) ? null : messageRef.current);
  useFocusOnChange(released, () => released === null ? null : generateTitleRef.current);
  return { messageRef, generateTitleRef, focusReleased: () => setReleased(Symbol("released")) };
}
