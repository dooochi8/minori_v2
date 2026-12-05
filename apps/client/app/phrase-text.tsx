import { Fragment } from "react";

export function PhraseText({ phrases }: { phrases: readonly string[] }) {
  return (
    <span className="phrases">
      {phrases.map((phrase, index) => (
        <Fragment key={`${index}-${phrase}`}>
          {index > 0 ? <wbr /> : null}
          {phrase}
        </Fragment>
      ))}
    </span>
  );
}
