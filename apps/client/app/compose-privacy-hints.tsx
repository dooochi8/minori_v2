import { findPrivacyHints, privacyHintLine, type PrivacyHint } from "./privacy-hints";

export interface ComposePrivacyHintsView {
  readonly id: string;
  readonly hints: readonly PrivacyHint[];
  readonly describedBy: string | undefined;
}

export function composePrivacyHints(id: string, inputs: readonly string[]): ComposePrivacyHintsView {
  const hints = findPrivacyHints(inputs);
  return { id, hints, describedBy: hints.length > 0 ? id : undefined };
}

export function ComposePrivacyHints({ view, lead }: { readonly view: ComposePrivacyHintsView; readonly lead: string }) {
  if (view.hints.length === 0) return null;
  return (
    <div className="compose-privacy-hints" id={view.id}>
      <p>{lead}</p>
      <ul>
        {view.hints.map((hint) => {
          const line = privacyHintLine(hint);
          return <li key={hint.kind}>{line.heading}<span aria-hidden="true">{line.masked}</span><span className="sr-only">{line.spoken}</span></li>;
        })}
      </ul>
    </div>
  );
}
