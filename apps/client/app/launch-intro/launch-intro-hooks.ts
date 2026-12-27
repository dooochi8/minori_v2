import { useSyncExternalStore } from "react";

import { prefersReducedMotion } from "../platform/use-prefers-reduced-motion.js";
import { webStorage } from "../platform/web-storage.js";
import { signedInMarker } from "../signed-in-marker.js";
import { createLaunchIntroStore, type LaunchIntroKind } from "./launch-intro-store";

const sharedLaunchIntroStore = createLaunchIntroStore({
  signedIn: () => signedInMarker.read(),
  reducedMotion: prefersReducedMotion,
  session: () => webStorage("session"),
  pathname: () => window.location.pathname,
});

function launchIntroBeforeHydration(): LaunchIntroKind {
  return "none";
}

export function useLaunchIntro() {
  const kind = useSyncExternalStore(sharedLaunchIntroStore.subscribe, sharedLaunchIntroStore.get, launchIntroBeforeHydration);
  return { kind, finish: sharedLaunchIntroStore.finish };
}
