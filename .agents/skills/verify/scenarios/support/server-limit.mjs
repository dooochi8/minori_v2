import { letTimePassAfter } from "./frame-watch.mjs";

export async function waitOutServerLimit(page, remainingMs) {
  await letTimePassAfter(page, Math.max(0, remainingMs), () => undefined);
}
