import "./compose-heading.css";

import { Link } from "react-router";

import { PhraseText } from "./phrase-text";

export type ComposeBack = {
  readonly to: string;
  readonly label: string;
};

export type ComposeNotice = {
  readonly summary: string;
  readonly details: string;
};

export function ComposeHeading({
  back,
  title,
  lede,
  notice,
}: {
  readonly back: ComposeBack;
  readonly title: readonly string[];
  readonly lede: string;
  readonly notice: ComposeNotice;
}) {
  return (
    <header className="compose-heading">
      <Link className="compose-heading__back" to={back.to}>{back.label}</Link>
      <h1><PhraseText phrases={title} /></h1>
      <p className="compose-heading__lede">{lede}</p>
      <details className="compose-heading__notice">
        <summary>{notice.summary}</summary>
        <p>{notice.details}</p>
      </details>
    </header>
  );
}
