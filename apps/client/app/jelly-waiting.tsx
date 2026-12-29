import { JellyEdit, JellyImage, type JellyHandle, type JellyIcon } from "madeofjelly";
import { useRef, useState } from "react";

import { jellyIconProps } from "./jelly-icon.js";
import { useRunWhen } from "./platform/use-run-when.js";
import { useScheduledTask } from "./platform/use-scheduled-task.js";

export type WaitingIconName = "write" | "draw";

const WAITING_ICONS: Readonly<Record<WaitingIconName, JellyIcon>> = { write: JellyEdit, draw: JellyImage };
const REPLAY_MS = 2_600;

export function JellyWaiting({ icon }: { readonly icon: WaitingIconName }) {
  const handle = useRef<JellyHandle>(null);
  const [replays, setReplays] = useState(0);
  useRunWhen(true, () => handle.current?.play());
  useScheduledTask(replays, REPLAY_MS, () => {
    handle.current?.play();
    setReplays((count) => count + 1);
  });
  const Icon = WAITING_ICONS[icon];
  return <Icon {...jellyIconProps("1.25rem")} ref={handle} trigger="manual" />;
}
