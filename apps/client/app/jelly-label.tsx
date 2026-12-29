import { JellyCheckpoint, JellyEdit, JellyImage, JellyShare, type JellyHandle, type JellyIcon } from "madeofjelly";
import { useRef, type ReactNode } from "react";

import { JELLY_ICON_PROPS } from "./jelly-icon.js";
import { useKeyedSubscription } from "./platform/use-keyed-subscription.js";
import "./jelly-label.css";

type PressIconName = "write" | "draw" | "keep" | "share";

const PRESS_ICONS: Readonly<Record<PressIconName, JellyIcon>> = {
  write: JellyEdit,
  draw: JellyImage,
  keep: JellyCheckpoint,
  share: JellyShare,
};

const PRESS_EVENTS = ["pointerdown", "click"] as const;
const UNAVAILABLE = ':disabled, [aria-disabled="true"]';

export function JellyLabel({ icon, children }: { readonly icon: PressIconName; readonly children: ReactNode }) {
  const label = useRef<HTMLSpanElement>(null);
  const handle = useRef<JellyHandle>(null);
  useKeyedSubscription(icon, (signal) => {
    const button = label.current?.closest("button");
    const stayStillWhenUnavailable = () => {
      if (button?.matches(UNAVAILABLE)) handle.current?.reset();
    };
    for (const type of PRESS_EVENTS) button?.addEventListener(type, stayStillWhenUnavailable, { signal });
  });
  const Icon = PRESS_ICONS[icon];
  return (
    <span className="jelly-label" ref={label}>
      <Icon {...JELLY_ICON_PROPS} ref={handle} trigger="click" />
      <span>{children}</span>
    </span>
  );
}
