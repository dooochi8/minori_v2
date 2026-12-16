import type { ReactNode } from "react";

export function CopyLabel({ copied, children }: { readonly copied: boolean; readonly children: ReactNode }) {
  if (!copied) return <>{children}</>;
  return (
    <span className="copy-label">
      <span className="sr-only">{children}</span>
      <svg className="copy-label__mark" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
        <g transform="translate(3 8.5) rotate(45)"><line className="copy-label__stroke" x1="0" y1="0" x2="4.9" y2="0" /></g>
        <g transform="translate(6.5 12) rotate(-49)"><line className="copy-label__stroke copy-label__stroke--long" x1="0" y1="0" x2="9.9" y2="0" /></g>
      </svg>
      <span aria-hidden="true">コピーしました</span>
    </span>
  );
}
