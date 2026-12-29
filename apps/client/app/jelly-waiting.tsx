import type { JellyHandle } from "madeofjelly";
import { useRef, useState } from "react";

import { jellyIconProps } from "./jelly-icon.js";
import { GENERATION_ICONS, type GenerationIconName } from "./jelly-label.js";
import { useRunWhen } from "./platform/use-run-when.js";
import { useScheduledTask } from "./platform/use-scheduled-task.js";

export const WAITING_REPLAY_MS = 2_600;

export function JellyWaiting({ icon }: { readonly icon: GenerationIconName }) {
  const handle = useRef<JellyHandle>(null);
  const [replays, setReplays] = useState(0);
  useRunWhen(true, () => handle.current?.play());
  useScheduledTask(replays, WAITING_REPLAY_MS, () => {
    handle.current?.play();
    setReplays((count) => count + 1);
  });
  const Icon = GENERATION_ICONS[icon];
  return <Icon {...jellyIconProps("1.25rem")} ref={handle} trigger="manual" />;
}
