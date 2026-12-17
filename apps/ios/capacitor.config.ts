import type { CapacitorConfig } from "@capacitor/cli";

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);
const DEVELOPMENT_WORKER_HOST = /^minori-v2-dev\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.workers\.dev$/u;

export type ServerSources = {
  readonly devServerUrl?: string | undefined;
  readonly testflightServerUrl?: string | undefined;
};

function parseOrigin(value: string): URL | undefined {
  if (!URL.canParse(value)) return undefined;
  const url = new URL(value);
  const isBareOrigin =
    url.username === "" && url.password === "" && url.pathname === "/" && url.search === "" && url.hash === "";
  return isBareOrigin ? url : undefined;
}

export function resolveDevServer(value: string | undefined): string | undefined {
  if (value === undefined || value === "") return undefined;
  const url = parseOrigin(value);
  if (url === undefined || url.protocol !== "http:" || !LOOPBACK_HOSTS.has(url.hostname)) {
    throw new Error("MINORI_IOS_DEV_SERVER_URL must be an http://localhost, http://127.0.0.1 or http://[::1] origin");
  }
  return url.origin;
}

export function resolveTestflightServer(value: string | undefined): string | undefined {
  if (value === undefined || value === "") return undefined;
  const url = parseOrigin(value);
  if (url === undefined || url.protocol !== "https:" || url.port !== "" || !DEVELOPMENT_WORKER_HOST.test(url.hostname)) {
    throw new Error("MINORI_IOS_TESTFLIGHT_SERVER_URL must be the https://minori-v2-dev.<account>.workers.dev origin");
  }
  return url.origin;
}

export function createConfig(sources: ServerSources): CapacitorConfig {
  const devServer = resolveDevServer(sources.devServerUrl);
  const testflightServer = resolveTestflightServer(sources.testflightServerUrl);
  if (devServer !== undefined && testflightServer !== undefined) {
    throw new Error("Set only one of MINORI_IOS_DEV_SERVER_URL and MINORI_IOS_TESTFLIGHT_SERVER_URL");
  }
  const url = devServer ?? testflightServer;
  return {
    appId: "jp.minori.app",
    appName: "minori",
    webDir: "../client/build/client",
    ...(url ? { server: { url } } : {}),
  };
}

export default createConfig({
  devServerUrl: process.env.MINORI_IOS_DEV_SERVER_URL,
  testflightServerUrl: process.env.MINORI_IOS_TESTFLIGHT_SERVER_URL,
});
