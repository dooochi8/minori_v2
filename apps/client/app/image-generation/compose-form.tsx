import type { ComposeFormProps } from "../compose-form-props";
import { ComposeConfirmedCard, ComposeInputCard, ComposeSubmitCard, composePrivacyNoteId } from "../compose-card";
import { ComposeLeaveDialog, useComposeLeaveGuard } from "../compose-leave-guard";
import { ComposePrivacyCheck } from "../compose-privacy-check";
import { gardenImageStop, selectedGarden } from "../garden-model";
import { GardenSelector } from "../garden-selector";
import { GardenGenerationBlock } from "../generation-block/garden-block";
import { textComposeRequest, textInputNames } from "../text-generation/compose-definition";
import { InputRows } from "../text-generation/input-rows";
import { useFieldInputs } from "../text-generation/use-field-inputs";
import { ImageAvailabilityNotice } from "./availability-notice";
import { imageNavigationDiscardsInput, type ImageComposeDefinition } from "./compose-definition";
import { imageComposeCopy, imageGenerationGuide, imageLeaveDialogCopy } from "./copy";
import { useImageGeneration } from "./hooks";
import { imageGenerationSituation } from "./model";
import { ImageGenerationResultPanel } from "./result-panel";

export function ImageComposeForm<Field extends string>({
  definition,
  gardenState,
  userId,
  onUnauthorized,
  onSelectGarden,
  onRefreshGardens,
  onRecheckGardens,
}: ComposeFormProps & { readonly definition: ImageComposeDefinition<Field> }) {
  const { featureId, copy } = definition;
  const entry = useFieldInputs(definition);
  const { values, check } = entry;
  const generation = useImageGeneration({
    featureId,
    organizationId: gardenState.selectedGardenId,
    userId,
    gardenStop: gardenImageStop(selectedGarden(gardenState), featureId),
    onGardenStopped: onRecheckGardens,
    onUnauthorized,
  });
  const navigation = useComposeLeaveGuard({
    hasInput: textInputNames(definition.inputs).some((name) => values[name].length > 0),
    selectedGardenId: gardenState.selectedGardenId,
    onSelectGarden,
    discardsInput: imageNavigationDiscardsInput,
  });

  const request = check.phase === "input" ? null : textComposeRequest(definition, values);
  const available = generation.availability === "available";
  const canRegenerate = generation.action === "regenerate";
  const canGenerate = available && check.phase === "confirmed" && !generation.busy && generation.action !== null;
  const guide = imageGenerationGuide(featureId, imageGenerationSituation({
    busy: generation.busy,
    runCheck: definition.needsRunCheck(generation),
    availability: generation.availability,
    canRegenerate,
  }));

  function generate() {
    if (!canGenerate || request?.kind !== "accepted") return;
    if (canRegenerate) void generation.regenerate(request.input);
    else void generation.submit(request.input);
  }

  return (
    <>
      <GardenSelector state={gardenState} onSelect={navigation.chooseGarden} onRetry={onRefreshGardens} />
      <GardenGenerationBlock gardenState={gardenState} featureId={featureId} onRecheck={onRecheckGardens} />
      <div className="compose-layout">
        <form className="compose-form" onSubmit={(event) => { event.preventDefault(); generate(); }} noValidate>
          <ImageAvailabilityNotice featureId={featureId} availability={generation.availability} onRetry={generation.refreshAvailability} />
          <ComposeInputCard
            featureId={featureId}
            heading={copy.inputHeading}
            privacyNote={imageComposeCopy.inputNote}
            disabled={generation.busy}
            onContinue={entry.continueToPrivacy}
          >
            <InputRows
              {...entry.rows}
              noteId={definition.noteDescribesInputs ? composePrivacyNoteId(featureId) : undefined}
              disabled={generation.busy}
            />
          </ComposeInputCard>

          {check.phase === "privacy" && request?.kind === "accepted" ? (
            <ComposePrivacyCheck
              screen={featureId}
              notice={{ text: copy.privacyNotice, whenHintsFound: "keep" }}
              inputs={Object.values(request.input)}
              disabled={generation.busy}
              titleRef={entry.privacyTitleRef}
              onConfirm={entry.confirmPrivacy}
              onBack={entry.backToInput}
            />
          ) : null}

          {check.phase === "confirmed" ? (
            <ComposeConfirmedCard
              titleId={`${featureId}-confirmed-title`}
              heading={imageComposeCopy.confirmedHeading}
              headingRef={entry.confirmedTitleRef}
              headingWidth={definition.confirmedHeadingWidth}
              message={available ? copy.confirmedMessage : imageComposeCopy.confirmedUnavailable}
              disabled={generation.busy}
              onBack={definition.confirmedCanGoBack ? entry.backToInput : null}
            />
          ) : null}

          {available ? (
            <section className="compose-policy" aria-labelledby={`${featureId}-availability-title`}>
              <h2 id={`${featureId}-availability-title`}>{copy.policyHeading}</h2>
              <p className="compose-policy__text">{copy.policyText}</p>
            </section>
          ) : null}

          <ComposeSubmitCard
            featureId={featureId}
            heading={copy.generateHeading}
            note={guide.note}
            trigger={{ type: "submit" }}
            icon="draw"
            buttonLabel={guide.button}
            canGenerate={canGenerate}
          />
        </form>
        <ImageGenerationResultPanel featureId={featureId} generation={generation} />
      </div>
      <ComposeLeaveDialog {...imageLeaveDialogCopy[featureId]} destination={navigation.pending} onStay={navigation.stay} onLeave={navigation.leave} />
    </>
  );
}
