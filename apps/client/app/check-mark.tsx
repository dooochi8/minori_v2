const CHECK_STROKES = [
  { key: "short", transform: "translate(3 8.5) rotate(45)", length: 4.9, long: false },
  { key: "long", transform: "translate(6.5 12) rotate(-49)", length: 9.9, long: true },
] as const;

export function CheckMark({ className, strokeClassName }: { readonly className: string; readonly strokeClassName: string }) {
  return (
    <svg className={className} viewBox="0 0 16 16" width="16" height="16" focusable="false" aria-hidden="true">
      {CHECK_STROKES.map((stroke) => (
        <g key={stroke.key} transform={stroke.transform}>
          <line className={stroke.long ? `${strokeClassName} ${strokeClassName}--long` : strokeClassName} x1="0" y1="0" x2={stroke.length} y2="0" />
        </g>
      ))}
    </svg>
  );
}
