import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const CLIENT_DIRECTORY = "apps/client";
const CLIENT_SOURCE = /^\/app\/.+(?<!\.d)\.tsx?$/u;

const NO_COVERAGE = Object.freeze({
  start: async () => undefined,
  finish: async () => undefined,
});

export function servedSource(url, webOrigin, root) {
  const { origin, pathname } = new URL(url);
  return origin === webOrigin && CLIENT_SOURCE.test(pathname) ? pathToFileURL(path.join(root, CLIENT_DIRECTORY, decodeURIComponent(pathname))).href : null;
}

export function toRawCoverage(entries, { webOrigin, root }) {
  return {
    result: entries.flatMap(({ url, source, functions }) => {
      const file = servedSource(url, webOrigin, root);
      return file === null || source === undefined ? [] : [{ url: file, source, functions }];
    }),
  };
}

export function createDriveCoverage({ directory, name, webOrigin, root }) {
  if (directory === undefined || directory === "") return NO_COVERAGE;
  return {
    start: (page) => page.coverage.startJSCoverage({ resetOnNavigation: false }),
    finish: async (page) => {
      const raw = toRawCoverage(await page.coverage.stopJSCoverage(), { webOrigin, root });
      await mkdir(directory, { recursive: true });
      await writeFile(path.join(directory, `browser-${name}.json`), JSON.stringify(raw));
    },
  };
}
