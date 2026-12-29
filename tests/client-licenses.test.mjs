import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("配信する madeofjelly の著作権表示は、使っている版の LICENSE と同じ", async () => {
  const [served, installed] = await Promise.all([
    readFile(new URL("../apps/client/public/licenses/madeofjelly.txt", import.meta.url), "utf8"),
    readFile(new URL("../apps/client/node_modules/madeofjelly/LICENSE", import.meta.url), "utf8"),
  ]);
  assert.match(installed, /^MIT License$/mu);
  assert.equal(served, installed);
});
