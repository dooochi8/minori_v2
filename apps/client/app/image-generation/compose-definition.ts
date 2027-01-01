import type { ComposeScreenField } from "../compose-check.js";
import type { TextComposeInputPart, TextComposeValues } from "../text-generation/compose-definition.js";
import type { ImageFeatureId, ImageGenerationAction, ImageGenerationInput, ImageGenerationState } from "./model.js";

export interface ImageComposeCopy {
  readonly inputHeading: string;
  readonly privacyNotice: string;
  readonly confirmedMessage: string;
  readonly policyHeading: string;
  readonly policyText: string;
  readonly generateHeading: string;
}

export type ImageComposeRequest<Field extends string> =
  | { readonly kind: "accepted"; readonly input: ImageGenerationInput }
  | { readonly kind: "rejected"; readonly field: Field };

export interface ImageRunSnapshot {
  readonly state: ImageGenerationState;
  readonly runId: string | null;
  readonly action: ImageGenerationAction;
}

export interface ImageComposeDefinition<Field extends string> extends TextComposeInputPart<Field> {
  readonly featureId: ImageFeatureId;
  readonly toRequest: (values: TextComposeValues<ComposeScreenField<Field>>) => ImageComposeRequest<Field>;
  readonly needsRunCheck: (run: ImageRunSnapshot) => boolean;
  readonly noteDescribesInputs: boolean;
  readonly confirmedCanGoBack: boolean;
  readonly copy: ImageComposeCopy;
}

export function imageNavigationDiscardsInput(
  current: Readonly<{ pathname: string }>,
  next: Readonly<{ pathname: string }>,
): boolean {
  return current.pathname !== next.pathname;
}
