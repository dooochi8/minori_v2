export const systemClock = {
  epochMs: (): number => Date.now(),
  isoString: (): string => new Date().toISOString(),
};
