import type { CapacitorConfig } from "@capacitor/cli";

export interface IosDevServer {
  readonly url: string;
}

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1"]);

export function resolveDevServer(value: string | undefined): IosDevServer | undefined {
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
    throw new Error("MINORI_IOS_DEV_SERVER_URL must be an http://localhost or http://127.0.0.1 origin");
  }
  return { url: url.origin };
}

const devServer = resolveDevServer(process.env.MINORI_IOS_DEV_SERVER_URL);

const config: CapacitorConfig = {
  appId: "jp.minori.app",
  appName: "minori",
  webDir: "../client/build/client",
  ...(devServer ? { server: { url: devServer.url } } : {}),
};

export default config;
