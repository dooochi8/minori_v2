import "./generation-done-mark.css";

import { JellyArrival } from "./jelly-arrival.js";

export function GenerationDoneMark({ shown }: { readonly shown: boolean }) {
  return shown ? <span className="generation-done-mark" aria-hidden="true"><JellyArrival icon="done" size="1em" /></span> : null;
}
