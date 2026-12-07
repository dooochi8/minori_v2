import type { CapacitorConfig } from "@capacitor/cli";

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function resolveDevServer(value: string | undefined): string | undefined {
  if (value === undefined || value === "") return undefined;
  const url = URL.canParse(value) ? new URL(value) : undefined;
  const isLoopbackOrigin =
    url !== undefined &&
    url.protocol === "http:" &&
    LOOPBACK_HOSTS.has(url.hostname) &&
    url.username === "" &&
    url.password === "" &&
    url.pathname === "/" &&
    url.search === "" &&
    url.hash === "";
  if (!isLoopbackOrigin) {
    throw new Error("MINORI_IOS_DEV_SERVER_URL must be an http://localhost, http://127.0.0.1 or http://[::1] origin");
  }
  return url.origin;
}

export function createConfig(devServerUrl: string | undefined): CapacitorConfig {
  const url = resolveDevServer(devServerUrl);
  return {
    appId: "jp.minori.app",
    appName: "minori",
    webDir: "../client/build/client",
    ...(url ? { server: { url } } : {}),
  };
}

export default createConfig(process.env.MINORI_IOS_DEV_SERVER_URL);
