import type { ReactNode } from "react";

import { usePrefersReducedMotion } from "../platform/use-prefers-reduced-motion.js";
import { useLaunchIntro } from "./launch-intro-hooks";
import { OrchardLaunchIntro } from "./orchard-launch-intro";
import { ReturningLaunchIntro } from "./returning-launch-intro";

export function LaunchIntroBoundary({ children }: { children: ReactNode }) {
  const intro = useLaunchIntro();
  const shown = usePrefersReducedMotion() && intro.kind === "orchard" ? "returning" : intro.kind;
  return (
    <>
      <div className="launch-intro-host" inert={intro.kind !== "none"}>
        {children}
      </div>
      {shown === "orchard" ? <OrchardLaunchIntro onFinish={intro.finish} /> : null}
      {shown === "returning" ? <ReturningLaunchIntro onFinish={intro.finish} /> : null}
    </>
  );
}
