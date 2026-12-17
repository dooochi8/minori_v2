import "./check-mark.css";

const CHECK_STROKES = [
  { key: "short", transform: "translate(3 8.5) rotate(45)", length: 4.9, className: "check-mark__stroke" },
  { key: "long", transform: "translate(6.5 12) rotate(-49)", length: 9.9, className: "check-mark__stroke check-mark__stroke--long" },
] as const;

export function CheckMark({ className, drawn }: { readonly className: string; readonly drawn: boolean }) {
  return (
    <svg className={`check-mark ${className}`} data-drawn={drawn || undefined} viewBox="0 0 16 16" width="16" height="16" focusable="false" aria-hidden="true">
      {CHECK_STROKES.map((stroke) => (
        <g key={stroke.key} transform={stroke.transform}>
          <line className={stroke.className} x1="0" y1="0" x2={stroke.length} y2="0" />
        </g>
      ))}
    </svg>
  );
}
