import { useRef, useState, type PointerEvent } from "react";

import { useFocusOnChange } from "../platform/use-focus-on-change.js";
import { useKeyedSubscription } from "../platform/use-keyed-subscription.js";
import { useScheduledTask } from "../platform/use-scheduled-task.js";
import { LaunchIntroOverlay, OPEN_LEAVE, SKIP_LEAVE, type LeaveTiming } from "./launch-intro-overlay";
import { playOrchard } from "./orchard/player";
import { ORCHARD_DURATION_MS } from "./orchard/timeline";

export const ORCHARD_STALL_GRACE_MS = 1500;

type OrchardPhase = "playing" | "leaving" | "fading";

const LEAVE_OF: Readonly<Record<OrchardPhase, LeaveTiming | null>> = { playing: null, leaving: OPEN_LEAVE, fading: SKIP_LEAVE };

export function OrchardLaunchIntro({ onFinish }: { onFinish: () => void }) {
  const [phase, setPhase] = useState<OrchardPhase>("playing");
  const overlayRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const endAs = (next: OrchardPhase) => setPhase((current) => (current === "playing" ? next : current));
  const skip = () => endAs("fading");

  useFocusOnChange("orchard", () => overlayRef.current);
  useKeyedSubscription("orchard", (signal) => {
    if (canvasRef.current !== null) playOrchard(canvasRef.current, { signal, onEnd: () => endAs("leaving") });
  });
  useScheduledTask(phase === "playing" ? phase : null, ORCHARD_DURATION_MS + ORCHARD_STALL_GRACE_MS, () => endAs("leaving"));

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.isPrimary && event.button === 0) skip();
  };

  return (
    <LaunchIntroOverlay ref={overlayRef} kind="orchard" phase={phase} leave={LEAVE_OF[phase]} onSkip={skip} onFinish={onFinish} onPointerDown={onPointerDown}>
      <canvas ref={canvasRef} className="launch-intro__orchard" aria-hidden="true" />
    </LaunchIntroOverlay>
  );
}
