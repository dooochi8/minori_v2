import { waitFor } from "./scheduler.js";

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

export function abortIfRequested(signal: AbortSignal): void {
  if (signal.aborted) throw signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
}

export async function yieldUnlessAborted(signal: AbortSignal): Promise<void> {
  abortIfRequested(signal);
  await waitFor(0, signal);
  abortIfRequested(signal);
}
