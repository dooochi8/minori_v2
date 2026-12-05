import { Fragment } from "react";

export function PhraseText({ phrases }: { phrases: readonly string[] }) {
  return (
    <span className="phrase-text">
      {phrases.map((phrase, index) => (
        <Fragment key={index}>
          {index > 0 ? <wbr /> : null}
          {phrase}
        </Fragment>
      ))}
    </span>
  );
}
