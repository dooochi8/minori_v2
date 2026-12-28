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
  const served = entries.flatMap(({ url, source, functions }) => {
    const file = servedSource(url, webOrigin, root);
    return file === null ? [] : [{ url: file, source, functions }];
  });
  const result = served.filter(({ source }) => source !== undefined);
  return { result, withoutSource: served.length - result.length };
}

export function createDriveCoverage({ directory, name, webOrigin, root, log = console.log }) {
  if (directory === undefined || directory === "") return NO_COVERAGE;
  return {
    start: (page) => page.coverage.startJSCoverage({ resetOnNavigation: false }),
    finish: async (page) => {
      const raw = toRawCoverage(await page.coverage.stopJSCoverage(), { webOrigin, root });
      if (raw.withoutSource > 0) log(`drive-coverage: ${name} で本文を読めなかった画面のコード ${raw.withoutSource} 件は、届いた分岐を数えられない。`);
      await mkdir(directory, { recursive: true });
      await writeFile(path.join(directory, `browser-${name}.json`), JSON.stringify(raw));
    },
  };
}
