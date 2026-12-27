import { useRef, useState } from "react";

import { useFocusOnChange } from "../platform/use-focus-on-change.js";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import { useScheduledTask } from "../platform/use-scheduled-task.js";
import { END_LEAVE, LaunchIntroOverlay, SKIP_LEAVE, type LaunchIntroPhase, type LeaveTiming } from "./launch-intro-overlay";
import { playOrchard } from "./orchard/player";
import { ORCHARD_DURATION_MS } from "./orchard/timeline";

export const ORCHARD_STALL_GRACE_MS = 1500;

type OrchardPhase = Extract<LaunchIntroPhase, "playing" | "leaving" | "fading">;

const LEAVE_OF: Readonly<Record<OrchardPhase, LeaveTiming | null>> = { playing: null, leaving: END_LEAVE, fading: SKIP_LEAVE };

export function OrchardLaunchIntro({ onFinish }: { onFinish: () => void }) {
  const [phase, setPhase] = useState<OrchardPhase>("playing");
  const overlayRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const endAs = (next: OrchardPhase) => setPhase((current) => (current === "playing" ? next : current));

  useFocusOnChange("orchard", () => overlayRef.current);
  useKeyedSubscription("orchard", (signal) => {
    if (canvasRef.current !== null) playOrchard(canvasRef.current, { signal, onEnd: () => endAs("leaving") });
  });
  useScheduledTask(phase === "playing" ? phase : null, ORCHARD_DURATION_MS + ORCHARD_STALL_GRACE_MS, () => endAs("leaving"));

  return (
    <LaunchIntroOverlay ref={overlayRef} kind="orchard" phase={phase} leave={LEAVE_OF[phase]} onSkip={() => endAs("fading")} onFinish={onFinish}>
      <canvas ref={canvasRef} className="launch-intro__orchard" aria-hidden="true" />
    </LaunchIntroOverlay>
  );
}
