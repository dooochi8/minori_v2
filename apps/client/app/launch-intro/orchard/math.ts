export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function progressBetween(value: number, start: number, end: number): number {
  return clamp01((value - start) / (end - start));
}

export function easeInOutSine(progress: number): number {
  return (1 - Math.cos(Math.PI * progress)) / 2;
}

export function easeInOutCubic(progress: number): number {
  return progress < 0.5 ? 4 * progress ** 3 : 1 - (2 - 2 * progress) ** 3 / 2;
}

export type SeededRandom = () => number;

export function createSeededRandom(seed: number): SeededRandom {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}
