import { isRecord } from "@minori/contracts";

declare global {
  interface Window {
    readonly Capacitor?: unknown;
  }
}

export function isInsideNativeApp(runtime: Pick<Window, "Capacitor"> = window): boolean {
  const bridge = runtime.Capacitor;
  return isRecord(bridge) && typeof bridge.isNativePlatform === "function" && bridge.isNativePlatform() === true;
}
