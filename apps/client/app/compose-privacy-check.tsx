import type { Ref } from "react";

import { findPrivacyHints, privacyHintLine, PRIVACY_HINTS_FOUND, PRIVACY_HINTS_LEAD } from "./privacy-hints";

export type ComposePrivacyScreen = "mail" | "nurie" | "youroku" | "geki" | "seisaku" | "illust" | "kotoba" | "otayori" | "denwa" | "hiyari" | "asobi" | "hattatsu" | "ehon";

export interface ComposePrivacyNotice {
  readonly text: string;
  readonly whenHintsFound: "keep" | "replace";
}

const HINTS_LEAD: Readonly<Record<ComposePrivacyNotice["whenHintsFound"], string>> = {
  keep: PRIVACY_HINTS_FOUND,
  replace: PRIVACY_HINTS_LEAD,
};

export function ComposePrivacyCheck({ screen, notice, inputs, disabled = false, titleRef, onConfirm, onBack }: {
  readonly screen: ComposePrivacyScreen;
  readonly notice: ComposePrivacyNotice;
  readonly inputs: readonly string[];
  readonly disabled?: boolean;
  readonly titleRef: Ref<HTMLHeadingElement>;
  readonly onConfirm: () => void;
  readonly onBack: () => void;
}) {
  const titleId = `${screen}-privacy-title`;
  const hintsId = `${screen}-privacy-hints`;
  const hints = findPrivacyHints(inputs);
  const found = hints.length > 0;
  return (
    <section className="compose-card" aria-labelledby={titleId}>
      <div className="compose-card__heading">
        <div>
          <h2 ref={titleRef} tabIndex={-1} id={titleId}>個人情報の確認</h2>
        </div>
      </div>
      {found && notice.whenHintsFound === "replace" ? null : <p className="compose-privacy">{notice.text}</p>}
      {found ? (
        <div className="compose-privacy-hints" id={hintsId}>
          <p>{HINTS_LEAD[notice.whenHintsFound]}</p>
          <ul>
            {hints.map((hint) => {
              const line = privacyHintLine(hint);
              return <li key={hint.kind}>{line.heading}<span aria-hidden="true">{line.masked}</span><span className="sr-only">{line.spoken}</span></li>;
            })}
          </ul>
        </div>
      ) : null}
      <div className="compose-check-actions">
        <button className="compose-secondary form-primary-button" type="button" disabled={disabled} aria-describedby={found ? hintsId : undefined} onClick={onConfirm}>
          確認して続ける
        </button>
        <button className="compose-copy" type="button" disabled={disabled} onClick={onBack}>
          入力に戻る
        </button>
      </div>
    </section>
  );
}
