import type { ReactNode } from "react";
import { JellyDoneMark } from "./jelly-done-mark.js";
import "./copy-label.css";

export function CopyLabel({ copied, children }: { readonly copied: boolean; readonly children: ReactNode }) {
  return (
    <span className="copy-label" data-copied={copied || undefined}>
      <span className="copy-label__idle jelly-row">
        <JellyDoneMark icon="copy" done={false} />
        <span>{children}</span>
      </span>
      <span className="copy-label__done jelly-row" aria-hidden="true">
        <JellyDoneMark icon="copy" done={copied} />
        コピーしました
      </span>
    </span>
  );
}
