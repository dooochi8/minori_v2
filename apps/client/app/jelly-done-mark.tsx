import { JellyCopy, JellyDownload, type JellyHandle, type JellyIcon } from "madeofjelly";
import { useRef } from "react";

import { CheckMark } from "./check-mark.js";
import { JELLY_ICON_PROPS } from "./jelly-icon.js";
import { usePrefersReducedMotion } from "./platform/use-prefers-reduced-motion.js";
import { useRunWhen } from "./platform/use-run-when.js";
import "./jelly-done-mark.css";

type DoneIconName = "copy" | "download";

const DONE_ICONS: Readonly<Record<DoneIconName, JellyIcon>> = { copy: JellyCopy, download: JellyDownload };

export function JellyDoneMark({ icon, done }: { readonly icon: DoneIconName; readonly done: boolean }) {
  const handle = useRef<JellyHandle>(null);
  const reduceMotion = usePrefersReducedMotion();
  useRunWhen(done, () => handle.current?.play());
  const Icon = DONE_ICONS[icon];
  return (
    <span className="jelly-done-mark" data-done={done || undefined} aria-hidden="true">
      {done && reduceMotion ? <CheckMark className="jelly-done-mark__check check-mark--still-when-reduced" drawn /> : <Icon {...JELLY_ICON_PROPS} ref={handle} trigger="manual" />}
    </span>
  );
}
