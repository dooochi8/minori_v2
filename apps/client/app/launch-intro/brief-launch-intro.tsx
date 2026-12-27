import { useState } from "react";

import { BrandMark } from "../brand-mark";
import { END_LEAVE, LaunchIntroOverlay, SKIP_LEAVE, type LaunchIntroPhase, type LeaveTiming } from "./launch-intro-overlay";

type BriefPhase = Extract<LaunchIntroPhase, "opening" | "fading">;

const LEAVE_OF: Readonly<Record<BriefPhase, LeaveTiming>> = { opening: { ...END_LEAVE, delayMs: 810 }, fading: SKIP_LEAVE };

export function BriefLaunchIntro({ onFinish }: { onFinish: () => void }) {
  const [phase, setPhase] = useState<BriefPhase>("opening");
  return (
    <LaunchIntroOverlay key={phase} kind="brief" phase={phase} leave={LEAVE_OF[phase]} onSkip={() => setPhase("fading")} onFinish={onFinish}>
      <div className="launch-intro__stage">
        <span className="launch-intro__bloom" aria-hidden="true" />
        <div className="launch-intro__mark">
          <BrandMark className="launch-mark" />
        </div>
      </div>
    </LaunchIntroOverlay>
  );
}
