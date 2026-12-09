export const LAUNCH_INTRO_SEEN_KEY = "minori:launch-intro-seen";
export const LAUNCH_INTRO_SESSION_KEY = "minori:launch-intro-session";
export const LAUNCH_INTRO_PATHNAME = "/";

export type ShownLaunchIntro = "first" | "returning";
export type LaunchIntroKind = "none" | ShownLaunchIntro;

type IntroStorage = Pick<Storage, "getItem" | "setItem">;
type IntroStorageAccessor = () => IntroStorage;

export type LaunchIntroEnvironment = {
  readonly local: IntroStorageAccessor;
  readonly session: IntroStorageAccessor;
  readonly pathname: () => string;
};

export type LaunchIntroFacts = {
  readonly pathname: string;
  readonly seen: boolean;
  readonly sessionStarted: boolean;
};

export function decideLaunchIntro({ pathname, seen, sessionStarted }: LaunchIntroFacts): LaunchIntroKind {
  if (sessionStarted || pathname !== LAUNCH_INTRO_PATHNAME) return "none";
  return seen ? "returning" : "first";
}

function readFlag(getStorage: IntroStorageAccessor, key: string, fallback: boolean): boolean {
  try {
    return getStorage().getItem(key) !== null;
  } catch {
    return fallback;
  }
}

function writeFlag(getStorage: IntroStorageAccessor, key: string): void {
  try {
    getStorage().setItem(key, "1");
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
      seen: readFlag(environment.local, LAUNCH_INTRO_SEEN_KEY, true),
      sessionStarted: readFlag(environment.session, LAUNCH_INTRO_SESSION_KEY, false),
    });
    writeFlag(environment.session, LAUNCH_INTRO_SESSION_KEY);
    return kind;
  };
  return {
    get: () => {
      current ??= decide();
      return current;
    },
    finish: () => {
      if (current === null || current === "none") return;
      if (current === "first") writeFlag(environment.local, LAUNCH_INTRO_SEEN_KEY);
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
