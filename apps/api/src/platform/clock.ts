export const systemClock = Object.freeze({
  epochMs: (): number => Date.now(),
  isoString: (): string => new Date().toISOString(),
});
