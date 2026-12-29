import type { SignedInMemory } from "../signed-in-marker.js";

export const LAUNCH_INTRO_SESSION_KEY = "minori:launch-intro-session";
export const LAUNCH_INTRO_PATHNAME = "/";

export type ShownLaunchIntro = "orchard" | "brief";
export type LaunchIntroKind = "none" | ShownLaunchIntro;

type SessionStorageAccessor = () => Pick<Storage, "getItem" | "setItem">;

export type LaunchIntroEnvironment = {
  readonly signedIn: () => SignedInMemory;
  readonly reducedMotion: () => boolean;
  readonly session: SessionStorageAccessor;
  readonly pathname: () => string;
};

export type LaunchIntroFacts = {
  readonly pathname: string;
  readonly signedIn: SignedInMemory;
  readonly reducedMotion: boolean;
  readonly sessionStarted: boolean;
};

export function decideLaunchIntro({ pathname, signedIn, reducedMotion, sessionStarted }: LaunchIntroFacts): LaunchIntroKind {
  if (sessionStarted || pathname !== LAUNCH_INTRO_PATHNAME) return "none";
  return signedIn === "signed_out" && !reducedMotion ? "orchard" : "brief";
}

function hasSessionStarted(session: SessionStorageAccessor): boolean {
  try {
    return session().getItem(LAUNCH_INTRO_SESSION_KEY) !== null;
  } catch {
    return false;
  }
}

function markSessionStarted(session: SessionStorageAccessor): void {
  try {
    session().setItem(LAUNCH_INTRO_SESSION_KEY, "1");
  } catch {
    return;
  }
}

export type LaunchIntroStore = {
  readonly get: () => LaunchIntroKind;
  readonly finish: () => void;
  readonly subscribe: (listener: () => void) => () => void;
};

export function createLaunchIntroStore(environment: LaunchIntroEnvironment): LaunchIntroStore {
  let current: LaunchIntroKind | null = null;
  const listeners = new Set<() => void>();
  const decide = (): LaunchIntroKind => {
    const kind = decideLaunchIntro({
      pathname: environment.pathname(),
      signedIn: environment.signedIn(),
      reducedMotion: environment.reducedMotion(),
      sessionStarted: hasSessionStarted(environment.session),
    });
    markSessionStarted(environment.session);
    return kind;
  };
  return {
    get: () => {
      current ??= decide();
      return current;
    },
    finish: () => {
      if (current === null || current === "none") return;
      current = "none";
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
