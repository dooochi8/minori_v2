import { letTimePass } from "./frame-watch.mjs";

export async function waitOutServerLimit(page, remainingMs) {
  await letTimePass(page, Math.max(0, remainingMs));
}
