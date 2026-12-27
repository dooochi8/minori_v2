import { useRef, type RefObject } from "react";

import type { ComposeCheckState, ComposeScreenField } from "./compose-check";
import { useFocusOnChange } from "./platform/use-focus-on-change.js";

export interface ComposeCheckFocus {
  readonly privacyTitleRef: RefObject<HTMLHeadingElement | null>;
  readonly confirmedTitleRef: RefObject<HTMLHeadingElement | null>;
  readonly backToInput: () => void;
}

function isScreenField<Field extends string>(fieldIds: Readonly<Record<ComposeScreenField<Field>, string>>, field: Field): field is ComposeScreenField<Field> {
  return Object.hasOwn(fieldIds, field);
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
  const fieldElement = (field: ComposeScreenField<Field>) => document.getElementById(fieldIds[field]);
  useFocusOnChange(check, () => {
    switch (check.phase) {
      case "input":
        return check.error === null ? null : fieldElement(isScreenField(fieldIds, check.error.field) ? check.error.field : firstField);
      case "privacy":
        return privacyTitleRef.current;
      case "confirmed":
        return confirmedTitleRef.current;
    }
  });
  return {
    privacyTitleRef,
    confirmedTitleRef,
    backToInput: () => {
      back();
      fieldElement(firstField)?.focus();
    },
  };
}
