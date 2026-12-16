import { useId } from "react";

export function LaunchMark() {
  const gradientId = useId();
  return (
    <svg className="launch-mark" viewBox="0 0 120 120" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id={gradientId} cx="38%" cy="32%" r="72%">
          <stop offset="0%" stopColor="var(--color-accent-glow)" />
          <stop offset="58%" stopColor="var(--primary-main)" />
          <stop offset="100%" stopColor="var(--primary-dark)" />
        </radialGradient>
      </defs>
      <path
        fill={`url("#${gradientId}")`}
        d="M64 9c18 2 34 13 41 30 7 18 2 38-11 52-12 13-30 21-48 18-17-3-31-15-36-32-5-16-1-35 10-48C31 15 46 7 64 9Z"
      />
    </svg>
  );
}
