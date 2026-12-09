export const LAUNCH_INTRO_SEEN_KEY = "minori:launch-intro-seen";
export const LAUNCH_INTRO_SESSION_KEY = "minori:launch-intro-session";
export const LAUNCH_INTRO_PATHNAME = "/";

export type LaunchIntroKind = "none" | "first" | "returning";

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

export const SWIPE_FLY_DISTANCE_RATIO = 0.25;
export const SWIPE_FLY_VELOCITY = 0.5;
export const TAP_SLOP_PX = 8;
export const DOWNWARD_RESISTANCE = 0.2;
export const FLY_MIN_MS = 180;
export const FLY_MAX_MS = 480;
export const FLY_DEFAULT_VELOCITY = 1.2;
export const FLY_MIN_VELOCITY = 0.6;
export const VELOCITY_WINDOW_MS = 100;

export type PointerSample = { readonly y: number; readonly time: number };

export function dragOffset(deltaY: number): number {
  return deltaY < 0 ? deltaY : deltaY * DOWNWARD_RESISTANCE;
}

export function releaseVelocity(samples: readonly PointerSample[]): number {
  const last = samples.at(-1);
  if (last === undefined) return 0;
  const first = samples.find((sample) => last.time - sample.time <= VELOCITY_WINDOW_MS) ?? last;
  const elapsed = last.time - first.time;
  return elapsed > 0 ? (last.y - first.y) / elapsed : 0;
}

export type ReleaseOutcome =
  | { readonly kind: "tap" }
  | { readonly kind: "fly"; readonly velocity: number }
  | { readonly kind: "return" };

export type ReleaseFacts = {
  readonly deltaY: number;
  readonly deltaX: number;
  readonly velocity: number;
  readonly height: number;
};

export function releaseOutcome({ deltaY, deltaX, velocity, height }: ReleaseFacts): ReleaseOutcome {
  if (Math.abs(deltaY) <= TAP_SLOP_PX && Math.abs(deltaX) <= TAP_SLOP_PX) return { kind: "tap" };
  const upwardDistance = -deltaY;
  const upwardVelocity = -velocity;
  if (upwardDistance <= 0) return { kind: "return" };
  if (upwardVelocity >= SWIPE_FLY_VELOCITY || upwardDistance >= height * SWIPE_FLY_DISTANCE_RATIO) {
    return { kind: "fly", velocity: Math.max(upwardVelocity, FLY_MIN_VELOCITY) };
  }
  return { kind: "return" };
}

export function flyDurationMs(remainingPx: number, upwardVelocity: number): number {
  const speed = upwardVelocity > 0 ? upwardVelocity : FLY_DEFAULT_VELOCITY;
  const duration = Math.max(remainingPx, 0) / speed;
  return Math.round(Math.min(FLY_MAX_MS, Math.max(FLY_MIN_MS, duration)));
}
