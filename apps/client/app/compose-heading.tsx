import "./compose-heading.css";

import type { AiRunFeatureId } from "@minori/contracts";

import { BackLink, type BackLinkTarget } from "./back-link";
import { LineIcon } from "./line-icon";
import { PhraseText } from "./phrase-text";

export type ComposeBack = BackLinkTarget;

export type ComposeNotice = {
  readonly summary: string;
  readonly details: string;
};

export function ComposeHeading({
  featureId,
  back,
  title,
  lede,
  notice,
}: {
  readonly featureId: AiRunFeatureId;
  readonly back: ComposeBack;
  readonly title: readonly string[];
  readonly lede: string;
  readonly notice: ComposeNotice;
}) {
  return (
    <header className="compose-heading">
      <BackLink {...back} />
      <h1><PhraseText phrases={title} /></h1>
      <span className="compose-heading__mark" data-ai-app={featureId}><LineIcon name={featureId} /></span>
      <p className="compose-heading__lede">{lede}</p>
      <details className="compose-heading__notice">
        <summary>{notice.summary}</summary>
        <p>{notice.details}</p>
      </details>
    </header>
  );
}
