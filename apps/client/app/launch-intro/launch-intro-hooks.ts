import { useSyncExternalStore } from "react";

import { createLaunchIntroStore, type LaunchIntroKind } from "./launch-intro-store";

const sharedLaunchIntroStore = createLaunchIntroStore({
  local: () => window.localStorage,
  session: () => window.sessionStorage,
  pathname: () => window.location.pathname,
});

function launchIntroBeforeHydration(): LaunchIntroKind {
  return "none";
}

export function useLaunchIntro() {
  const kind = useSyncExternalStore(sharedLaunchIntroStore.subscribe, sharedLaunchIntroStore.get, launchIntroBeforeHydration);
  return { kind, finish: sharedLaunchIntroStore.finish };
}
