import type { AiRunFeatureId } from "@minori/contracts";
import { useMemo, useState } from "react";

import type { ComposeCheckState, ComposeScreenField } from "../compose-check.js";
import { useComposeCheckFocus } from "../compose-check-focus.js";
import { blankTextInputs, textInputError, textInputIds, textInputNames, type TextComposeInputPart, type TextComposeInputs, type TextComposeValues } from "./compose-definition.js";
import { createTextInputCheck, reduceTextInputCheck, type TextInputCheckAction } from "./input-check.js";

export function useFieldInputs<Field extends string>(definition: TextComposeInputPart<Field> & { readonly featureId: AiRunFeatureId }) {
  type Name = ComposeScreenField<Field>;
  const inputs: TextComposeInputs<Name> = definition.inputs;
  const inputIds = useMemo(() => textInputIds(definition.featureId, inputs), [definition.featureId, inputs]);
  const [firstField] = textInputNames(inputs);
  const [values, setValues] = useState<TextComposeValues<Name>>(() => blankTextInputs(inputs));
  const [check, setCheck] = useState<ComposeCheckState<Field>>(createTextInputCheck);
  const { inputField, privacyTitleRef, confirmedTitleRef, backToInput } = useComposeCheckFocus(check, {
    fieldIds: inputIds,
    firstField,
    back: () => advanceCheck({ type: "back" }),
  });

  function advanceCheck(action: TextInputCheckAction<Field, TextComposeValues<Name>>) {
    setCheck((current) => reduceTextInputCheck<Field, TextComposeValues<Name>>(current, action, (entered) => textInputError(definition, entered)));
  }

  return {
    values,
    check,
    firstFieldId: inputIds[firstField],
    rows: {
      inputs,
      inputField,
      values,
      onEdit: (name: Name, value: string) => {
        setValues((current) => ({ ...current, [name]: value }));
        advanceCheck({ type: "edit", field: name });
      },
    },
    privacyTitleRef,
    confirmedTitleRef,
    backToInput,
    continueToPrivacy: check.phase === "input" ? () => advanceCheck({ type: "continue", draft: values }) : null,
    confirmPrivacy: () => advanceCheck({ type: "confirm" }),
    requireConfirmation: () => advanceCheck({ type: "back" }),
    clear: () => {
      setValues(blankTextInputs(inputs));
      setCheck(createTextInputCheck());
    },
  };
}
