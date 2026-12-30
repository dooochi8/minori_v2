import { useState } from "react";

import type { GenerationIconName } from "./jelly-label.js";
import { JellyWaiting } from "./jelly-waiting.js";
import { useRevealOnMount } from "./platform/use-reveal-on-mount.js";
import { useScheduledTask } from "./platform/use-scheduled-task.js";
import "./generation-progress.css";

const SECOND_MS = 1000;

type GenerationKind = "text" | "image";

const GENERATIONS: Readonly<Record<GenerationKind, { readonly icon: GenerationIconName; readonly label: string }>> = {
  text: { icon: "write", label: "下書きを作っています" },
  image: { icon: "draw", label: "画像を作っています" },
};

export function GenerationProgress({ making, revealed, now = Date.now }: { readonly making: GenerationKind; readonly revealed: boolean; readonly now?: () => number }) {
  const { icon, label } = GENERATIONS[making];
  const progress = useRevealOnMount<HTMLParagraphElement>(revealed);
  const [startedAt] = useState(now);
  const [tick, setTick] = useState(0);
  const elapsedMs = Math.max(0, now() - startedAt);
  useScheduledTask(tick, SECOND_MS - (elapsedMs % SECOND_MS), () => setTick((count) => count + 1));
  return (
    <p className="generation-progress" ref={progress}>
      <span className="generation-progress__icon"><JellyWaiting icon={icon} /></span>
      <span className="generation-progress__label">{label}</span>
      <span className="generation-progress__elapsed" aria-hidden="true">{Math.floor(elapsedMs / SECOND_MS)}秒</span>
    </p>
  );
}
