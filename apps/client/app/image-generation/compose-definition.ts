import type { ComposeHeadingWidth } from "../compose-card.js";
import type { TextComposeInputPart } from "../text-generation/compose-definition.js";
import type { ImageFeatureId, ImageGenerationAction, ImageGenerationInput, ImageGenerationState } from "./model.js";

export interface ImageComposeCopy {
  readonly inputHeading: string;
  readonly privacyNotice: string;
  readonly confirmedMessage: string;
  readonly policyHeading: string;
  readonly policyText: string;
  readonly generateHeading: string;
}

export interface ImageRunSnapshot {
  readonly state: ImageGenerationState;
  readonly runId: string | null;
  readonly action: ImageGenerationAction;
}

export interface ImageComposeDefinition<Field extends string> extends TextComposeInputPart<Field, ImageGenerationInput> {
  readonly featureId: ImageFeatureId;
  readonly needsRunCheck: (run: ImageRunSnapshot) => boolean;
  readonly noteDescribesInputs: boolean;
  readonly confirmedCanGoBack: boolean;
  readonly confirmedHeadingWidth: ComposeHeadingWidth;
  readonly copy: ImageComposeCopy;
}

export function imageNavigationDiscardsInput(
  current: Readonly<{ pathname: string }>,
  next: Readonly<{ pathname: string }>,
): boolean {
  return current.pathname !== next.pathname;
}
