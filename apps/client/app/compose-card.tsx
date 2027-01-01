import type { AiRunFeatureId } from "@minori/contracts";
import type { ReactNode, RefObject } from "react";

import { JellyLabel, type GenerationIconName } from "./jelly-label.js";

export type ComposeHeadingWidth = "text" | "card";

export type ComposeTrigger =
  | { readonly type: "submit" }
  | { readonly type: "button"; readonly onPress: () => void };

interface CardTitleProps {
  readonly id: string;
  readonly heading: string;
  readonly headingRef?: RefObject<HTMLHeadingElement | null> | undefined;
  readonly focusable?: boolean;
}

function CardTitle({ id, heading, headingRef, focusable = headingRef !== undefined }: CardTitleProps) {
  return <h2 ref={headingRef} tabIndex={focusable ? -1 : undefined} id={id}>{heading}</h2>;
}

export function ComposeCardHeading({ badge, ...title }: Omit<CardTitleProps, "focusable"> & { readonly badge?: string }) {
  return (
    <div className="compose-card__heading">
      <CardTitle {...title} />
      {badge === undefined ? null : <span className="compose-badge">{badge}</span>}
    </div>
  );
}

export function composePrivacyNoteId(featureId: AiRunFeatureId): string {
  return `${featureId}-privacy-note`;
}

export function ComposeInputCard({ featureId, heading, privacyNote, disabled = false, onContinue, children }: {
  readonly featureId: AiRunFeatureId;
  readonly heading: string;
  readonly privacyNote: string;
  readonly disabled?: boolean;
  readonly onContinue: (() => void) | null;
  readonly children: ReactNode;
}) {
  const titleId = `${featureId}-input-title`;
  return (
    <section className="compose-card" aria-labelledby={titleId}>
      <ComposeCardHeading id={titleId} heading={heading} badge="下書き" />
      {children}
      <p className="compose-privacy" id={composePrivacyNoteId(featureId)}>{privacyNote}</p>
      {onContinue === null ? null : (
        <div className="compose-check-actions">
          <button className="compose-secondary form-primary-button" type="button" disabled={disabled} onClick={onContinue}>確認へ進む</button>
        </div>
      )}
    </section>
  );
}

export function ComposeConfirmedCard({ titleId, heading, headingRef, headingWidth = "text", message, disabled = false, onBack }: {
  readonly titleId: string;
  readonly heading: string;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly headingWidth?: ComposeHeadingWidth;
  readonly message: string;
  readonly disabled?: boolean;
  readonly onBack: (() => void) | null;
}) {
  const Heading = headingWidth === "card" ? CardTitle : ComposeCardHeading;
  return (
    <section className="compose-card" role="status" aria-labelledby={titleId}>
      <Heading id={titleId} heading={heading} headingRef={headingRef} />
      <p className="compose-privacy">{message}</p>
      {onBack === null ? null : (
        <div className="compose-check-actions">
          <button className="compose-copy" type="button" disabled={disabled} onClick={onBack}>入力に戻る</button>
        </div>
      )}
    </section>
  );
}

export function ComposeSubmitCard({ featureId, heading, headingRef, headingFocusable = headingRef !== undefined, note, icon, buttonLabel, canGenerate, trigger, notices, children }: {
  readonly featureId: AiRunFeatureId;
  readonly heading: string;
  readonly headingRef?: RefObject<HTMLHeadingElement | null> | undefined;
  readonly headingFocusable?: boolean;
  readonly note: string;
  readonly icon: GenerationIconName;
  readonly buttonLabel: string;
  readonly canGenerate: boolean;
  readonly trigger: ComposeTrigger;
  readonly notices?: ReactNode;
  readonly children?: ReactNode;
}) {
  const titleId = `${featureId}-generate-title`;
  const noteId = `${featureId}-generation-note`;
  return (
    <section className="compose-submit-card" aria-labelledby={titleId}>
      <div>
        <CardTitle id={titleId} heading={heading} headingRef={headingRef} focusable={headingFocusable} />
        <p id={noteId} className="compose-submit-card__note">{note}</p>
        {children}
      </div>
      {notices}
      <button className="compose-generate form-primary-button" type={trigger.type} onClick={trigger.type === "button" ? trigger.onPress : undefined} disabled={!canGenerate} aria-disabled={!canGenerate} aria-describedby={noteId}>
        <JellyLabel icon={icon}>{buttonLabel}</JellyLabel>
      </button>
    </section>
  );
}
