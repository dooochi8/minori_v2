import { writeFile } from "node:fs/promises";
import path from "node:path";

import { COUNTED_ACTIONS, COUNTED_CHECKS } from "../../scripts/drive-checks.mjs";

const methods = (names) => Object.fromEntries(names.map((name) => [name, async () => undefined]));

function createPage(waits, videoDirectory) {
  const locatorPrototype = { ...methods([...COUNTED_CHECKS.locator, ...COUNTED_ACTIONS.locator]), ariaSnapshot: async () => "", page: () => page };
  const video = path.join(videoDirectory ?? "", "recorded.webm");
  const page = {
    ...methods([...COUNTED_CHECKS.page, ...COUNTED_ACTIONS.page, "unrouteAll"]),
    keyboard: methods(COUNTED_ACTIONS.keyboard),
    mouse: methods(COUNTED_ACTIONS.mouse),
    touchscreen: methods(COUNTED_ACTIONS.touchscreen),
    on: () => undefined,
    url: () => "http://localhost:1/login",
    locator: () => Object.create(locatorPrototype),
    screenshot: ({ path: file }) => writeFile(file, ""),
    video: () => ({ path: async () => { await writeFile(video, ""); return video; } }),
    waitForResponse: (_match, { timeout } = {}) => new Promise((_resolve, reject) => {
      waits.push(() => reject(new Error("waitForResponse: Target page, context or browser has been closed")));
      if (timeout !== undefined) setTimeout(() => reject(new Error(`waitForResponse: Timeout ${timeout}ms exceeded`)), timeout);
    }),
  };
  return page;
}

export const chromium = {
  launch: async () => {
    const waits = [];
    return {
      version: () => "fake",
      newContext: async ({ recordVideo } = {}) => {
        const opened = [];
        return {
          ...methods(["addInitScript", "unrouteAll", "close"]),
          tracing: { start: async () => undefined, stop: ({ path: file }) => writeFile(file, "") },
          on: (_event, listener) => opened.push(listener),
          newPage: async () => {
            const page = createPage(waits, recordVideo?.dir);
            for (const listener of opened) listener(page);
            return page;
          },
        };
      },
      close: async () => { for (const closeWait of waits) closeWait(); },
    };
  },
};
