import assert from "node:assert/strict";
import { access } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { openAsNewLaunch } from "../.agents/skills/verify/scenarios/support/launch-intro.mjs";
import { DEFAULT_INITIAL_SESSION_STORAGE, repositoryRoot } from "../scripts/verify-app.mjs";

const [SESSION_KEY] = Object.keys(DEFAULT_INITIAL_SESSION_STORAGE);

function browserTab({ imageExists }) {
  const storage = new Map([[SESSION_KEY, "1"]]);
  const launches = [];
  let current = { pathname: "/", contentType: "text/html" };
  const appStartsLate = () => {
    if (current.contentType === "text/html") storage.set(SESSION_KEY, "1");
  };
  return {
    launches,
    goto: async (pathname) => {
      appStartsLate();
      const isImage = pathname.endsWith(".webp") && imageExists;
      current = { pathname, contentType: isImage ? "image/webp" : "text/html" };
      if (!isImage) launches.push({ pathname, newLaunch: !storage.has(SESSION_KEY) });
    },
    evaluate: async (read, argument) => withGlobals({
      window: { sessionStorage: { removeItem: (key) => storage.delete(key) } },
      document: { contentType: current.contentType },
    }, () => read(argument)),
  };
}

function withGlobals(values, run) {
  const names = Object.keys(values);
  const originals = names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  Object.assign(globalThis, values);
  try {
    return run();
  } finally {
    for (const [name, original] of originals) {
      if (original === undefined) delete globalThis[name];
      else Object.defineProperty(globalThis, name, original);
    }
  }
}

test("前の画面の JS が遅れて起動しても、次に開く画面は新しい起動になる", async () => {
  for (const pathname of ["/", "/login"]) {
    const page = browserTab({ imageExists: true });
    await openAsNewLaunch(page, pathname);
    assert.deepEqual(page.launches, [{ pathname, newLaunch: true }]);
  }
});

test("印を消すための画像がなくアプリの画面が開いたら、演出を待たずに理由を出して落ちる", async () => {
  await assert.rejects(openAsNewLaunch(browserTab({ imageExists: false }), "/"), /アプリの JS がない画像の文書で消す.*text\/html/u);
  await access(path.join(repositoryRoot, "apps/client/public/brand/minori-mark.webp"));
});
