import "./generation-done-mark.css";

import { CheckMark } from "./check-mark.js";

export function GenerationDoneMark({ shown }: { readonly shown: boolean }) {
  return shown ? <CheckMark className="generation-done-mark check-mark--still-when-reduced" drawn /> : null;
}
