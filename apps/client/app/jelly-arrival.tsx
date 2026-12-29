import { JellyCheck, JellyInbox, type JellyHandle, type JellyIcon } from "madeofjelly";
import { useRef } from "react";

import { jellyIconProps, type JellySize } from "./jelly-icon.js";
import { useRunWhen } from "./platform/use-run-when.js";

type ArrivalIconName = "done" | "empty";

const ARRIVAL_ICONS: Readonly<Record<ArrivalIconName, JellyIcon>> = { done: JellyCheck, empty: JellyInbox };

export function JellyArrival({ icon, size }: { readonly icon: ArrivalIconName; readonly size: JellySize }) {
  const handle = useRef<JellyHandle>(null);
  useRunWhen(true, () => handle.current?.play());
  const Icon = ARRIVAL_ICONS[icon];
  return <Icon {...jellyIconProps(size)} ref={handle} trigger="manual" />;
}
