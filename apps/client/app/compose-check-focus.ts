import { useRef, type RefObject } from "react";

import { placeComposeError, type ComposeCheckState, type ComposeScreenField, type PlacedComposeError } from "./compose-check";
import { composeFieldFrame } from "./compose-field";
import { useFocusOnChange } from "./platform/use-focus-on-change.js";

export interface ComposeCheckFocus {
  readonly inputError: PlacedComposeError | null;
  readonly privacyTitleRef: RefObject<HTMLHeadingElement | null>;
  readonly confirmedTitleRef: RefObject<HTMLHeadingElement | null>;
  readonly backToInput: () => void;
}

export function useComposeCheckFocus<Field extends string>(
  check: ComposeCheckState<Field>,
  { fieldIds, firstField, back }: {
    readonly fieldIds: Readonly<Record<ComposeScreenField<Field>, string>>;
    readonly firstField: ComposeScreenField<Field>;
    readonly back: () => void;
  },
): ComposeCheckFocus {
  const privacyTitleRef = useRef<HTMLHeadingElement>(null);
  const confirmedTitleRef = useRef<HTMLHeadingElement>(null);
  const inputError = check.error === null ? null : placeComposeError(check.error, { fieldIds, firstField });
  useFocusOnChange(check, () => {
    switch (check.phase) {
      case "input":
        return inputError === null ? null : document.getElementById(inputError.fieldId);
      case "privacy":
        return privacyTitleRef.current;
      case "confirmed":
        return confirmedTitleRef.current;
    }
  }, { reveal: composeFieldFrame });
  return {
    inputError,
    privacyTitleRef,
    confirmedTitleRef,
    backToInput: () => {
      back();
      document.getElementById(fieldIds[firstField])?.focus();
    },
  };
}
