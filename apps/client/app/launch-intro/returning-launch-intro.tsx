import { useState, type PointerEvent } from "react";

import { LaunchIntroOverlay, OPEN_LEAVE, SKIP_LEAVE, type LeaveTiming } from "./launch-intro-overlay";
import { BrandMark } from "../brand-mark";

const OPENING_LEAVE: LeaveTiming = { ...OPEN_LEAVE, delayMs: 810 };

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
