import { ComposeConfirmedCard, ComposeInputCard, ComposeSubmitCard, composePrivacyNoteId } from "../compose-card";
import { ComposeLeaveDialog, useComposeLeaveGuard } from "../compose-leave-guard";
import { ComposePrivacyCheck } from "../compose-privacy-check";
import { gardenImageStop, selectedGarden } from "../garden-model";
import { GardenSelector } from "../garden-selector";
import { GardenGenerationBlock } from "../generation-block/garden-block";
import { textInputNames } from "../text-generation/compose-definition";
import type { TextComposeFormProps } from "../text-generation/compose-page";
import { InputRows } from "../text-generation/input-rows";
import { useFieldInputs } from "../text-generation/use-field-inputs";
import { ImageAvailabilityNotice } from "./availability-notice";
import { imageNavigationDiscardsInput, type ImageComposeDefinition } from "./compose-definition";
import { imageGenerationGuide, imageLeaveDialogCopy } from "./copy";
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
}: TextComposeFormProps & { readonly definition: ImageComposeDefinition<Field> }) {
  const { featureId, copy } = definition;
  const { rows, values, check, ...entry } = useFieldInputs(definition);
  const generation = useImageGeneration({
    featureId,
    organizationId: gardenState.selectedGardenId,
    userId,
    gardenStop: gardenImageStop(selectedGarden(gardenState), featureId),
    onGardenStopped: onRecheckGardens,
    onUnauthorized,
  });
  const navigation = useComposeLeaveGuard({
    hasInput: textInputNames(rows.inputs).some((name) => values[name].length > 0),
    selectedGardenId: gardenState.selectedGardenId,
    onSelectGarden,
    discardsInput: imageNavigationDiscardsInput,
  });

  const request = definition.toRequest(values);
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
    if (!canGenerate || request.kind === "rejected") return;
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
            privacyNote="入力内容は確認後、生成時に送信します。入力はURLやブラウザストレージへ保存せず、ページ・園・ログイン状態を切り替えると失われます。保存した生成結果はAI結果の履歴から再取得できます。入力がある間の画面移動・園切替は破棄前に確認します。児童の氏名や顔など、個人を特定する情報は入力しないでください。"
            disabled={generation.busy}
            onContinue={entry.continueToPrivacy}
          >
            <InputRows
              {...rows}
              inputField={(name) => definition.noteDescribesInputs ? { ...rows.inputField(name), noteId: composePrivacyNoteId(featureId) } : rows.inputField(name)}
              disabled={generation.busy}
            />
          </ComposeInputCard>

          {check.phase === "privacy" && request.kind === "accepted" ? (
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
              heading="入力内容を確認しました"
              headingRef={entry.confirmedTitleRef}
              headingWidth={definition.confirmedCanGoBack ? "text" : "card"}
              message={available ? copy.confirmedMessage : "利用できる状態になるまで、生成は始まりません。"}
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
