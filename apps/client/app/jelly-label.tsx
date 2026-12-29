import { JellyCheckpoint, JellyEdit, JellyImage, JellyShare, type JellyHandle, type JellyIcon } from "madeofjelly";
import { useRef, type ReactNode } from "react";

import { BUTTON_ICON_PROPS } from "./jelly-icon.js";
import { useKeyedSubscription } from "./platform/use-keyed-subscription.js";

export type GenerationIconName = "write" | "draw";
type PressIconName = GenerationIconName | "keep" | "share";

export const GENERATION_ICONS: Readonly<Record<GenerationIconName, JellyIcon>> = { write: JellyEdit, draw: JellyImage };

const PRESS_ICONS: Readonly<Record<PressIconName, JellyIcon>> = {
  ...GENERATION_ICONS,
  keep: JellyCheckpoint,
  share: JellyShare,
};

export function JellyLabel({ icon, children }: { readonly icon: PressIconName; readonly children: ReactNode }) {
  const label = useRef<HTMLSpanElement>(null);
  const handle = useRef<JellyHandle>(null);
  useKeyedSubscription(icon, (signal) => {
    const button = label.current?.closest("button");
    const stayStillWhenDisabled = () => {
      if (button?.matches(":disabled")) handle.current?.reset();
    };
    button?.addEventListener("pointerdown", stayStillWhenDisabled, { signal });
  });
  const Icon = PRESS_ICONS[icon];
  return (
    <span className="jelly-row" ref={label}>
      <Icon {...BUTTON_ICON_PROPS} ref={handle} trigger="click" />
      <span>{children}</span>
    </span>
  );
}
