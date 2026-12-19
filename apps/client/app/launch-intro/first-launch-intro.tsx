import { useRef, useState, type CSSProperties, type PointerEvent } from "react";

import { useFocusOnChange } from "../platform/use-focus-on-change.js";
import { LaunchIntroOverlay, type LeaveTiming } from "./launch-intro-overlay";
import { BrandMark } from "../brand-mark";
import { SKIP_LEAVE } from "./returning-launch-intro";
import {
  dragOffset,
  flyDurationMs,
  FLY_DEFAULT_VELOCITY,
  releaseOutcome,
  releaseVelocity,
  type PointerSample,
} from "./swipe-physics";

type FirstPhase =
  | { readonly kind: "resting" }
  | { readonly kind: "dragging"; readonly offset: number }
  | { readonly kind: "flying"; readonly to: number; readonly durationMs: number }
  | { readonly kind: "fading" };

type Gesture = {
  readonly pointerId: number;
  readonly originX: number;
  readonly originY: number;
  samples: readonly PointerSample[];
};

function leaveOf(phase: FirstPhase): LeaveTiming | null {
  if (phase.kind === "flying") return { delayMs: 0, durationMs: phase.durationMs };
  if (phase.kind === "fading") return SKIP_LEAVE;
  return null;
}

function markStyle(phase: FirstPhase): CSSProperties | undefined {
  if (phase.kind === "dragging") return { transform: `translate3d(0, ${phase.offset}px, 0)` };
  if (phase.kind === "flying") return { transform: `translate3d(0, ${phase.to}px, 0)`, transitionDuration: `${phase.durationMs}ms` };
  return undefined;
}

export function FirstLaunchIntro({ onFinish }: { onFinish: () => void }) {
  const [phase, setPhase] = useState<FirstPhase>({ kind: "resting" });
  const gestureRef = useRef<Gesture | null>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  useFocusOnChange("first", () => overlayRef.current);
  const leave = leaveOf(phase);

  const fly = (from: number, velocity: number) => {
    const height = overlayRef.current?.clientHeight;
    if (leave !== null || height === undefined) return;
    setPhase({ kind: "flying", to: -height, durationMs: flyDurationMs(from + height, velocity) });
  };

  const start = () => fly(0, FLY_DEFAULT_VELOCITY);

  const skip = () => {
    if (leave !== null) return;
    gestureRef.current = null;
    setPhase({ kind: "fading" });
  };

  const rest = (event: PointerEvent<HTMLDivElement>) => {
    if (gestureRef.current?.pointerId !== event.pointerId) return;
    gestureRef.current = null;
    setPhase({ kind: "resting" });
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (leave !== null || !event.isPrimary || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    gestureRef.current = {
      pointerId: event.pointerId,
      originX: event.clientX,
      originY: event.clientY,
      samples: [{ y: event.clientY, time: event.timeStamp }],
    };
    setPhase({ kind: "dragging", offset: 0 });
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (gesture === null || gesture.pointerId !== event.pointerId) return;
    gesture.samples = [...gesture.samples, { y: event.clientY, time: event.timeStamp }];
    setPhase({ kind: "dragging", offset: dragOffset(event.clientY - gesture.originY) });
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (gesture === null || gesture.pointerId !== event.pointerId) return;
    gestureRef.current = null;
    const deltaY = event.clientY - gesture.originY;
    const outcome = releaseOutcome({
      deltaY,
      deltaX: event.clientX - gesture.originX,
      velocity: releaseVelocity([...gesture.samples, { y: event.clientY, time: event.timeStamp }]),
      height: overlayRef.current?.clientHeight ?? 0,
    });
    if (outcome.kind === "tap") start();
    else if (outcome.kind === "fly") fly(dragOffset(deltaY), outcome.velocity);
    else setPhase({ kind: "resting" });
  };

  return (
    <LaunchIntroOverlay ref={overlayRef} kind="first" phase={phase.kind} leave={leave} onSkip={skip} onFinish={onFinish}>
      <div
        className="launch-intro__stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={rest}
        onLostPointerCapture={rest}
      >
        <div className="launch-intro__mark" style={markStyle(phase)}>
          <span className="launch-intro__glow" aria-hidden="true" />
          <button className="launch-intro__start" type="button" aria-label="はじめる" onClick={start}>
            <BrandMark className="launch-mark" />
          </button>
        </div>
      </div>
      <p className="launch-intro__hint" aria-hidden="true">上へスワイプして、はじめる</p>
    </LaunchIntroOverlay>
  );
}
