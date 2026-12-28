import type { ReactNode } from "react";

import { BriefLaunchIntro } from "./brief-launch-intro";
import { useLaunchIntro } from "./launch-intro-hooks";
import { OrchardLaunchIntro } from "./orchard-launch-intro";

export function LaunchIntroBoundary({ children }: { children: ReactNode }) {
  const intro = useLaunchIntro();
  return (
    <>
      <div className="launch-intro-host" inert={intro.kind !== "none"}>
        {children}
      </div>
      {intro.kind === "orchard" ? <OrchardLaunchIntro onFinish={intro.finish} /> : null}
      {intro.kind === "brief" ? <BriefLaunchIntro onFinish={intro.finish} /> : null}
    </>
  );
}
