import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const CLIENT_DIRECTORY = "apps/client";
const CLIENT_SOURCE = /^\/app\/.+(?<!\.d)\.tsx?$/u;
const READ_TIMEOUT_MS = 10_000;
const KEEP_COUNTS_ACROSS_PAGE_LOADS = "--enable-features=CDPScreenshotNewSurface,RenderDocument:level/crashed-frame";

const NO_COVERAGE = Object.freeze({
  launchOptions: {},
  start: async () => undefined,
  finish: async () => undefined,
});

export function servedSource(url, webOrigin, root) {
  if (!URL.canParse(url)) return null;
  const { origin, pathname } = new URL(url);
  return origin === webOrigin && CLIENT_SOURCE.test(pathname) ? pathToFileURL(path.join(root, CLIENT_DIRECTORY, decodeURIComponent(pathname))).href : null;
}

function executedLength(functions) {
  return Math.max(...functions.map(({ ranges }) => ranges[0].endOffset));
}

async function readServed(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
  return response.ok ? response.text() : null;
}

function countAppLoads(page, isAppCode) {
  let loads = 0;
  let runsApp = false;
  page.on("response", (response) => {
    if (response.frame() !== page.mainFrame()) return;
    if (response.request().isNavigationRequest()) runsApp = false;
    else if (response.status() < 400 && isAppCode(response.url())) runsApp = true;
  });
  page.on("load", () => {
    if (runsApp) loads += 1;
    runsApp = false;
  });
  return () => loads;
}

function recordedLoads(served) {
  const executions = new Map();
  for (const { url, functions: [{ ranges: [module] }] } of served) executions.set(url, (executions.get(url) ?? 0) + module.count);
  return Math.max(0, ...executions.values());
}

export async function toRawCoverage(entries, { webOrigin, root, read = readServed }) {
  const served = entries.flatMap(({ url, functions }) => {
    const file = servedSource(url, webOrigin, root);
    return file === null ? [] : [{ url, file, functions }];
  });
  const urls = [...new Set(served.map(({ url }) => url))];
  const texts = new Map(await Promise.all(urls.map(async (url) => [url, await read(url)])));
  const result = served.flatMap(({ url, file, functions }) => {
    const source = texts.get(url);
    return source !== null && source.length === executedLength(functions) ? [{ url: file, source, functions }] : [];
  });
  return { result, unreadable: served.length - result.length, loads: recordedLoads(served) };
}

export function createDriveCoverage({ directory, name, webOrigin, root, read, log = console.log }) {
  if (directory === undefined || directory === "") return NO_COVERAGE;
  let session = null;
  let countLoads = null;
  return {
    launchOptions: { args: [KEEP_COUNTS_ACROSS_PAGE_LOADS] },
    start: async (page) => {
      session = await page.context().newCDPSession(page);
      await session.send("Profiler.enable");
      await session.send("Profiler.startPreciseCoverage", { callCount: true, detailed: true });
      countLoads = countAppLoads(page, (url) => servedSource(url, webOrigin, root) !== null);
    },
    finish: async () => {
      const { result } = await session.send("Profiler.takePreciseCoverage");
      const { unreadable, loads: recorded, ...raw } = await toRawCoverage(result, { webOrigin, root, read });
      const loads = countLoads();
      if (recorded < loads) throw new Error(`drive-coverage: ${name} は画面を ${loads} 回読み込んだのに、実行の記録は ${recorded} 回分しかない。Chromium が画面の読み込みで記録を捨てるようになったか、launchOptions の指定が効いていない。`);
      if (unreadable > 0) log(`drive-coverage: ${name} で、実行したコードの本文を読み直せなかった ${unreadable} 件は、届いた分岐を数えられない。`);
      await mkdir(directory, { recursive: true });
      await writeFile(path.join(directory, `browser-${name}.json`), JSON.stringify(raw));
    },
  };
}
