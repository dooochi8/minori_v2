import type { ReactNode } from "react";
import "./copy-label.css";

const CHECK_STROKES = [
  { key: "short", transform: "translate(3 8.5) rotate(45)", length: 4.9, className: "copy-label__stroke" },
  { key: "long", transform: "translate(6.5 12) rotate(-49)", length: 9.9, className: "copy-label__stroke copy-label__stroke--long" },
] as const;

export function CopyLabel({ copied, children }: { readonly copied: boolean; readonly children: ReactNode }) {
  return (
    <span className="copy-label" data-copied={copied || undefined}>
      <span className="copy-label__idle">{children}</span>
      <span className="copy-label__done" aria-hidden="true">
        <svg className="copy-label__mark" viewBox="0 0 16 16" width="16" height="16" focusable="false">
          {CHECK_STROKES.map((stroke) => <g key={stroke.key} transform={stroke.transform}><line className={stroke.className} x1="0" y1="0" x2={stroke.length} y2="0" /></g>)}
        </svg>
        コピーしました
      </span>
    </span>
  );
}
