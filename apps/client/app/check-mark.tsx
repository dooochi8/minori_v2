import "./check-mark.css";

export function CheckMark({ className }: { readonly className: string }) {
  return (
    <svg className={`check-mark ${className}`} viewBox="0 0 16 16" width="16" height="16" focusable="false" aria-hidden="true">
      <path d="M3 8.5 6.5 12 13 4.5" />
    </svg>
  );
}
