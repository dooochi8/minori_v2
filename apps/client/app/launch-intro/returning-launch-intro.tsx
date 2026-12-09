import { useState, type PointerEvent } from "react";

import { LaunchIntroOverlay, type LeaveTiming } from "./launch-intro-overlay";
import { LaunchMark } from "./launch-mark";

export const OPENING_LEAVE: LeaveTiming = { delayMs: 760, durationMs: 300 };
export const SKIP_LEAVE: LeaveTiming = { delayMs: 0, durationMs: 200 };

type ReturningPhase = "opening" | "fading";

export function ReturningLaunchIntro({ onFinish }: { onFinish: () => void }) {
  const [phase, setPhase] = useState<ReturningPhase>("opening");
  const skip = () => setPhase("fading");
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.isPrimary && event.button === 0) skip();
  };
  return (
    <LaunchIntroOverlay
      key={phase}
      kind="returning"
      phase={phase}
      leave={phase === "opening" ? OPENING_LEAVE : SKIP_LEAVE}
      onSkip={skip}
      onFinish={onFinish}
      onPointerDown={onPointerDown}
    >
      <div className="launch-intro__stage">
        <span className="launch-intro__bloom" aria-hidden="true" />
        <div className="launch-intro__mark">
          <LaunchMark />
        </div>
      </div>
    </LaunchIntroOverlay>
  );
}
