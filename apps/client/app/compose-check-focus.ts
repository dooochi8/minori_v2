import type { RefObject } from "react";

import { useFocusOnChange } from "./platform/use-focus-on-change.js";

export type ComposeCheckPhase = "input" | "privacy" | "confirmed" | "ready";

export interface ComposeCheckError<Field extends string> {
  readonly field: Field;
  readonly message: string;
}

export interface ComposeCheckFocusState<Field extends string> {
  readonly phase: ComposeCheckPhase;
  readonly error: ComposeCheckError<Field> | null;
}

type ScreenField<Field extends string> = Exclude<Field, "request">;

export interface ComposeCheckFocusTargets<Field extends string> {
  readonly fieldIds: Readonly<Record<ScreenField<Field>, string>>;
  readonly firstField: ScreenField<Field>;
  readonly privacyTitle: Readonly<RefObject<HTMLHeadingElement | null>>;
  readonly confirmed: () => HTMLElement | null | undefined;
}

function isScreenField<Field extends string>(fieldIds: Readonly<Record<ScreenField<Field>, string>>, field: Field): field is ScreenField<Field> {
  return Object.hasOwn(fieldIds, field);
}

export function useComposeCheckFocus<Field extends string>(
  check: ComposeCheckFocusState<Field>,
  targets: ComposeCheckFocusTargets<Field>,
): { readonly focusInput: () => void } {
  const fieldElement = (field: ScreenField<Field>) => document.getElementById(targets.fieldIds[field]);
  useFocusOnChange(check, () => {
    if (check.error !== null) return fieldElement(isScreenField(targets.fieldIds, check.error.field) ? check.error.field : targets.firstField);
    if (check.phase === "privacy") return targets.privacyTitle.current;
    if (check.phase === "input") return null;
    return targets.confirmed();
  });
  return { focusInput: () => fieldElement(targets.firstField)?.focus() };
}
