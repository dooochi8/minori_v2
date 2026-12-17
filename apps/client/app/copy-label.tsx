import type { ReactNode } from "react";
import { CheckMark } from "./check-mark.js";
import "./copy-label.css";

export function CopyLabel({ copied, children }: { readonly copied: boolean; readonly children: ReactNode }) {
  return (
    <span className="copy-label" data-copied={copied || undefined}>
      <span className="copy-label__idle">{children}</span>
      <span className="copy-label__done" aria-hidden="true">
        <CheckMark className="copy-label__mark" strokeClassName="copy-label__stroke" />
        コピーしました
      </span>
    </span>
  );
}
