import { decodeTextDraft, type TextDraftByFeature, type TextFeatureId, type TextFieldFeatureId } from "@minori/contracts";

import type { ComposeCheckError, ComposeCheckState, ComposeScreenField } from "../compose-check.js";
import type { LockableComposeLeaveDialogCopy } from "../compose-leave.js";
import { blankTextInputs, rejectedInputError, textComposeRequest, textInputIds, textInputNames, type TextComposeInputPart, type TextComposeValues } from "./compose-definition.js";
import type { TextRunState } from "./hooks.js";
import { reduceTextInputCheck, type TextInputCheckAction } from "./input-check.js";
import { textRunView, type TextRunCopy, type TextRunView } from "./run-view.js";

export type StructuredTextFeatureId = Exclude<TextFeatureId, TextFieldFeatureId>;

export interface StructuredComposeCopy {
  readonly inputHeading: string;
  readonly inputNote: string;
  readonly privacyNotice: string;
  readonly readyMessage: string;
  readonly originalHeading: string;
  readonly generateHeading: string;
  readonly generateNote: string;
  readonly generateButton: string;
  readonly regenerateButton: string;
}

export type StructuredComposeRequest<Field extends string> =
  | { readonly kind: "accepted"; readonly input: object }
  | { readonly kind: "rejected"; readonly error: ComposeCheckError<Field> };

export interface StructuredComposeDefinition<F extends StructuredTextFeatureId, Field extends string> {
  readonly featureId: F;
  readonly fieldIds: Readonly<Record<ComposeScreenField<Field>, string>>;
  readonly firstField: ComposeScreenField<Field>;
  readonly blankInput: StructuredComposeValues<Field>;
  readonly request: (input: StructuredComposeValues<Field>) => StructuredComposeRequest<Field>;
  readonly runCopy: TextRunCopy;
  readonly leaveDialog: LockableComposeLeaveDialogCopy;
  readonly copy: StructuredComposeCopy;
}

export type StructuredComposeValues<Field extends string> = TextComposeValues<ComposeScreenField<Field>>;

export function structuredInputs<F extends StructuredTextFeatureId, Field extends string>(
  featureId: F,
  part: TextComposeInputPart<Field>,
): Pick<StructuredComposeDefinition<F, Field>, "featureId" | "fieldIds" | "firstField" | "blankInput" | "request"> {
  return {
    featureId,
    fieldIds: textInputIds<ComposeScreenField<Field>>(featureId, part.inputs),
    firstField: textInputNames<ComposeScreenField<Field>>(part.inputs)[0],
    blankInput: blankTextInputs<ComposeScreenField<Field>>(part.inputs),
    request(input) {
      const request = textComposeRequest(part, input);
      return request.kind === "accepted" ? request : { kind: "rejected", error: rejectedInputError(part, request.field, input) };
    },
  };
}

export function structuredRunView<F extends StructuredTextFeatureId, Field extends string>(
  { featureId, runCopy }: Pick<StructuredComposeDefinition<F, Field>, "featureId" | "runCopy">,
  state: TextRunState<F>,
): TextRunView<TextDraftByFeature[F]> {
  return textRunView(state, { featureId, copy: runCopy, readDraft: (content) => decodeTextDraft(featureId, content) });
}

export function reduceStructuredCheck<F extends StructuredTextFeatureId, Field extends string>(
  definition: Pick<StructuredComposeDefinition<F, Field>, "request">,
  state: ComposeCheckState<Field>,
  action: TextInputCheckAction<Field, StructuredComposeValues<Field>>,
): ComposeCheckState<Field> {
  return reduceTextInputCheck(state, action, (entered) => {
    const requested = definition.request(entered);
    return requested.kind === "rejected" ? requested.error : null;
  });
}
