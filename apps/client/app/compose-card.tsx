import type { AiRunFeatureId } from "@minori/contracts";
import type { ReactNode, Ref } from "react";

import { JellyLabel, type GenerationIconName } from "./jelly-label.js";

type HeadingRef = Ref<HTMLHeadingElement>;

export function ComposeCardHeading({ id, heading, headingRef, badge }: {
  readonly id: string;
  readonly heading: string;
  readonly headingRef?: HeadingRef;
  readonly badge?: string;
}) {
  return (
    <div className="compose-card__heading">
      <h2 ref={headingRef} tabIndex={headingRef === undefined ? undefined : -1} id={id}>{heading}</h2>
      {badge === undefined ? null : <span className="compose-badge">{badge}</span>}
    </div>
  );
}

export function ComposeInputCard({ featureId, heading, privacyNote, disabled = false, onContinue, children }: {
  readonly featureId: AiRunFeatureId;
  readonly heading: string;
  readonly privacyNote: string;
  readonly disabled?: boolean;
  readonly onContinue: (() => void) | null;
  readonly children: ReactNode;
}) {
  return (
    <section className="compose-card" aria-labelledby={`${featureId}-input-title`}>
      <ComposeCardHeading id={`${featureId}-input-title`} heading={heading} badge="下書き" />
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

export function composePrivacyNoteId(featureId: AiRunFeatureId): string {
  return `${featureId}-privacy-note`;
}

export function ComposeConfirmedCard({ titleId, heading, headingRef, headingWidth = "text", message, disabled = false, onBack }: {
  readonly titleId: string;
  readonly heading: string;
  readonly headingRef: HeadingRef;
  readonly headingWidth?: "text" | "card";
  readonly message: string;
  readonly disabled?: boolean;
  readonly onBack: (() => void) | null;
}) {
  return (
    <section className="compose-card" role="status" aria-labelledby={titleId}>
      {headingWidth === "card"
        ? <h2 ref={headingRef} tabIndex={-1} id={titleId}>{heading}</h2>
        : <ComposeCardHeading id={titleId} heading={heading} headingRef={headingRef} />}
      <p className="compose-privacy">{message}</p>
      {onBack === null ? null : (
        <div className="compose-check-actions">
          <button className="compose-copy" type="button" disabled={disabled} onClick={onBack}>入力に戻る</button>
        </div>
      )}
    </section>
  );
}

export function ComposeSubmitCard({ featureId, heading, headingRef, note, icon, buttonLabel, canGenerate, onGenerate, notices, children }: {
  readonly featureId: AiRunFeatureId;
  readonly heading: string;
  readonly headingRef?: HeadingRef | undefined;
  readonly note: string;
  readonly icon: GenerationIconName;
  readonly buttonLabel: string;
  readonly canGenerate: boolean;
  readonly onGenerate?: () => void;
  readonly notices?: ReactNode;
  readonly children?: ReactNode;
}) {
  const titleId = `${featureId}-generate-title`;
  const noteId = `${featureId}-generation-note`;
  return (
    <section className="compose-submit-card" aria-labelledby={titleId}>
      <div>
        <h2 ref={headingRef} tabIndex={headingRef === undefined ? undefined : -1} id={titleId}>{heading}</h2>
        <p id={noteId} className="compose-submit-card__note">{note}</p>
        {children}
      </div>
      {notices}
      <button className="compose-generate form-primary-button" type={onGenerate === undefined ? "submit" : "button"} onClick={onGenerate} disabled={!canGenerate} aria-disabled={!canGenerate} aria-describedby={noteId}>
        <JellyLabel icon={icon}>{buttonLabel}</JellyLabel>
      </button>
    </section>
  );
}
