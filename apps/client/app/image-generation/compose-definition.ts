import type { TextComposeInputPart } from "../text-generation/compose-definition.js";
import type { ImageFeatureId, ImageGenerationInput } from "./model.js";

export interface ImageComposeCopy {
  readonly inputHeading: string;
  readonly privacyNotice: string;
  readonly confirmedMessage: string;
  readonly policyHeading: string;
  readonly policyText: string;
  readonly generateHeading: string;
}

export interface ImageComposeDefinition<Field extends string> extends TextComposeInputPart<Field, ImageGenerationInput> {
  readonly featureId: ImageFeatureId;
  readonly noteDescribesInputs: boolean;
  readonly copy: ImageComposeCopy;
}

export function imageNavigationDiscardsInput(
  current: Readonly<{ pathname: string }>,
  next: Readonly<{ pathname: string }>,
): boolean {
  return current.pathname !== next.pathname;
}
