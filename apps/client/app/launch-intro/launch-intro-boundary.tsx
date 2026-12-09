import type { ReactNode } from "react";

import { FirstLaunchIntro } from "./first-launch-intro";
import { useLaunchIntro } from "./launch-intro-hooks";
import { ReturningLaunchIntro } from "./returning-launch-intro";

export function LaunchIntroBoundary({ children }: { children: ReactNode }) {
  const intro = useLaunchIntro();
  return (
    <>
      <div className="launch-intro-host" inert={intro.kind !== "none"}>
        {children}
      </div>
      {intro.kind === "first" ? <FirstLaunchIntro onFinish={intro.finish} /> : null}
      {intro.kind === "returning" ? <ReturningLaunchIntro onFinish={intro.finish} /> : null}
    </>
  );
}
