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
