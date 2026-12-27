import type { AnimationEvent, CSSProperties, KeyboardEvent, PointerEvent, ReactNode, Ref } from "react";

import { useScheduledTask } from "../platform/use-scheduled-task.js";
import type { ShownLaunchIntro } from "./launch-intro-store";
import "./launch-intro.css";

export const FINISH_GRACE_MS = 1000;

export type LeaveTiming = { readonly delayMs: number; readonly durationMs: number };

export const OPEN_LEAVE: LeaveTiming = { delayMs: 0, durationMs: 250 };
export const SKIP_LEAVE: LeaveTiming = { delayMs: 0, durationMs: 200 };

type LeaveStyle = CSSProperties & { "--launch-intro-leave-ms": string; "--launch-intro-leave-delay-ms": string };

function leaveStyle(leave: LeaveTiming): LeaveStyle {
  return { "--launch-intro-leave-ms": `${leave.durationMs}ms`, "--launch-intro-leave-delay-ms": `${leave.delayMs}ms` };
}

export function LaunchIntroOverlay({
  ref,
  kind,
  phase,
  leave,
  onSkip,
  onFinish,
  onPointerDown,
  children,
}: {
  ref?: Ref<HTMLDivElement>;
  kind: ShownLaunchIntro;
  phase: string;
  leave: LeaveTiming | null;
  onSkip: () => void;
  onFinish: () => void;
  onPointerDown?: (event: PointerEvent<HTMLDivElement>) => void;
  children: ReactNode;
}) {
  useScheduledTask(leave, leave === null ? 0 : leave.delayMs + leave.durationMs + FINISH_GRACE_MS, onFinish);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") onSkip();
  };

  const onAnimationEnd = (event: AnimationEvent<HTMLDivElement>) => {
    if (leave !== null && event.target === event.currentTarget) onFinish();
  };

  return (
    <div
      ref={ref}
      className="launch-intro"
      role="dialog"
      aria-modal="true"
      aria-label="minori をはじめる"
      tabIndex={-1}
      data-kind={kind}
      data-phase={phase}
      data-leaving={leave === null ? undefined : ""}
      style={leave === null ? undefined : leaveStyle(leave)}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onAnimationEnd={onAnimationEnd}
    >
      <button className="launch-intro__skip" type="button" onClick={onSkip}>
        スキップ
      </button>
      {children}
    </div>
  );
}
