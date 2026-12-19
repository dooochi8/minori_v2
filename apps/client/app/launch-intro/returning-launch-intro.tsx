import { useState, type PointerEvent } from "react";

import { LaunchIntroOverlay, type LeaveTiming } from "./launch-intro-overlay";
import { BrandMark } from "../brand-mark";

export const OPENING_LEAVE: LeaveTiming = { delayMs: 810, durationMs: 250 };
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
          <BrandMark className="launch-mark" />
        </div>
      </div>
    </LaunchIntroOverlay>
  );
}
