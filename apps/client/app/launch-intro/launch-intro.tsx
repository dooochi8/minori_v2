import {
  useRef,
  useState,
  type AnimationEvent,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
} from "react";

import {
  dragOffset,
  flyDurationMs,
  FLY_DEFAULT_VELOCITY,
  releaseOutcome,
  releaseVelocity,
  type PointerSample,
} from "./launch-intro-model";
import { LaunchMark } from "./launch-mark";
import { useFocusOnChange } from "../platform/use-focus-on-change.js";
import { useScheduledTask } from "../platform/use-scheduled-task.js";
import "./launch-intro.css";

export const LAUNCH_INTRO_LEAVE_ANIMATIONS: ReadonlySet<string> = new Set(["launch-intro-leave", "launch-intro-open-leave"]);
export const SKIP_FADE_MS = 200;
export const OPENING_TOTAL_MS = 1060;
export const FINISH_GRACE_MS = 1000;

type IntroKind = "first" | "returning";

type Phase =
  | { readonly kind: "resting" }
  | { readonly kind: "dragging"; readonly offset: number }
  | { readonly kind: "opening" }
  | { readonly kind: "flying"; readonly to: number; readonly durationMs: number }
  | { readonly kind: "fading" };

type Gesture = {
  readonly pointerId: number;
  readonly originX: number;
  readonly originY: number;
  readonly samples: PointerSample[];
};

const initialPhase = (kind: IntroKind): Phase => (kind === "first" ? { kind: "resting" } : { kind: "opening" });

const isLeaving = (phase: Phase) => phase.kind === "flying" || phase.kind === "fading";

function markStyle(phase: Phase): CSSProperties | undefined {
  if (phase.kind === "dragging") return { transform: `translate3d(0, ${phase.offset}px, 0)` };
  if (phase.kind === "flying") {
    return { transform: `translate3d(0, ${phase.to}px, 0)`, transitionDuration: `${phase.durationMs}ms` };
  }
  return undefined;
}

function expectedEndMs(phase: Phase): number | null {
  if (phase.kind === "opening") return OPENING_TOTAL_MS;
  if (phase.kind === "flying") return phase.durationMs;
  if (phase.kind === "fading") return SKIP_FADE_MS;
  return null;
}

function overlayStyle(phase: Phase): CSSProperties | undefined {
  if (phase.kind === "flying") return { animationDuration: `${phase.durationMs}ms` };
  if (phase.kind === "fading") return { animationDuration: `${SKIP_FADE_MS}ms` };
  return undefined;
}

export function LaunchIntro({ kind, onFinish }: { kind: IntroKind; onFinish: () => void }) {
  const [phase, setPhase] = useState<Phase>(() => initialPhase(kind));
  const gestureRef = useRef<Gesture | null>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  useFocusOnChange(kind, () => (kind === "first" ? overlayRef.current : null));
  const endMs = expectedEndMs(phase);
  useScheduledTask(endMs === null ? null : phase, (endMs ?? 0) + FINISH_GRACE_MS, onFinish);

  const fly = (from: number, velocity: number, height: number) => {
    if (isLeaving(phase)) return;
    const to = -height;
    setPhase({ kind: "flying", to, durationMs: flyDurationMs(from - to, velocity) });
  };

  const skip = () => {
    if (isLeaving(phase)) return;
    gestureRef.current = null;
    setPhase({ kind: "fading" });
  };

  const start = () => fly(0, FLY_DEFAULT_VELOCITY, overlayRef.current?.clientHeight ?? 0);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (isLeaving(phase) || !event.isPrimary || event.button !== 0) return;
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
    gesture.samples.push({ y: event.clientY, time: event.timeStamp });
    setPhase({ kind: "dragging", offset: dragOffset(event.clientY - gesture.originY) });
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const gesture = gestureRef.current;
    if (gesture === null || gesture.pointerId !== event.pointerId) return;
    gestureRef.current = null;
    gesture.samples.push({ y: event.clientY, time: event.timeStamp });
    const deltaY = event.clientY - gesture.originY;
    const height = event.currentTarget.clientHeight;
    const outcome = releaseOutcome({
      deltaY,
      deltaX: event.clientX - gesture.originX,
      velocity: releaseVelocity(gesture.samples),
      height,
    });
    if (outcome.kind === "tap") start();
    else if (outcome.kind === "fly") fly(dragOffset(deltaY), outcome.velocity, height);
    else setPhase({ kind: "resting" });
  };

  const onPointerCancel = (event: PointerEvent<HTMLDivElement>) => {
    if (gestureRef.current?.pointerId !== event.pointerId) return;
    gestureRef.current = null;
    setPhase({ kind: "resting" });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") skip();
  };

  const onLeaveAnimationEnd = (event: AnimationEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget && LAUNCH_INTRO_LEAVE_ANIMATIONS.has(event.animationName)) onFinish();
  };

  const onOverlayPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (kind === "returning") skip();
    else onPointerDown(event);
  };

  return (
    <div
      ref={overlayRef}
      className="launch-intro"
      role="dialog"
      aria-modal="true"
      aria-label="minori をはじめる"
      tabIndex={-1}
      data-kind={kind}
      data-phase={phase.kind}
      style={overlayStyle(phase)}
      onPointerDown={onOverlayPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onKeyDown={onKeyDown}
      onAnimationEnd={onLeaveAnimationEnd}
    >
      <button
        className="launch-intro__skip"
        type="button"
        onPointerDown={(event) => event.stopPropagation()}
        onClick={skip}
      >
        スキップ
      </button>
      <div className="launch-intro__stage">
        <span className="launch-intro__bloom" aria-hidden="true" />
        <div className="launch-intro__mark" style={markStyle(phase)}>
          <span className="launch-intro__glow" aria-hidden="true" />
          {kind === "first" ? (
            <button
              className="launch-intro__start"
              type="button"
              aria-label="はじめる"
              onClick={start}
            >
              <LaunchMark />
            </button>
          ) : (
            <LaunchMark />
          )}
        </div>
      </div>
      {kind === "first" ? <p className="launch-intro__hint" aria-hidden="true">上へスワイプして、はじめる</p> : null}
    </div>
  );
}
