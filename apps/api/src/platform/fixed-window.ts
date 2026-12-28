export function fixedWindowStartMs(nowEpochMs: number, windowMs: number): number {
  if (!Number.isSafeInteger(nowEpochMs) || nowEpochMs < 0) throw new RangeError("window time must be a non-negative integer");
  return Math.floor(nowEpochMs / windowMs) * windowMs;
}

export function secondsUntilWindowEnd(windowStartMs: number, windowMs: number, nowEpochMs: number): number {
  const untilWindowEndMs = Math.min(windowStartMs + windowMs - nowEpochMs, windowMs);
  return Math.max(1, Math.ceil(untilWindowEndMs / 1000));
}
