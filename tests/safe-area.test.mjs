import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { DEVICE, insetIntrusions } from "../.agents/skills/verify/scenarios/safe-area.mjs";

const root = await readFile(new URL("../apps/client/app/root.tsx", import.meta.url), "utf8");

const viewport = { width: DEVICE.width, height: DEVICE.height };
const box = (label, top, bottom, pinned = false) => ({ label, top, bottom, width: 100, height: bottom - top, pinned });

test("iOS の WebView でセーフエリアの値を受け取れるように viewport-fit=cover を宣言する", () => {
  const meta = root.match(/<meta name="viewport" content="([^"]+)"/u);
  assert.ok(meta, "viewport の meta がない");
  assert.deepEqual(meta[1].split(",").map((part) => part.trim()), ["width=device-width", "initial-scale=1", "viewport-fit=cover"]);
});

test("上のセーフエリアに入る表示を重なりとして数える", () => {
  const found = insetIntrusions([box("a「minori」", 34, 60), box("h1「おかえり」", 62, 100)], viewport, DEVICE.insets);
  assert.equal(found.length, 1);
  assert.match(found[0], /^a「minori」（上端 34px・下端 60px、使える範囲 62〜840px）$/u);
});

test("下のセーフエリアは固定表示だけを数え、スクロールで届く本文は数えない", () => {
  const found = insetIntrusions([box("p「本文」", 800, 900), box("a「ホーム」", 780, 850, true), box("a「設定」", 760, 840, true)], viewport, DEVICE.insets);
  assert.deepEqual(found, ["a「ホーム」（上端 780px・下端 850px、使える範囲 62〜840px）"]);
});

test("大きさのない要素と画面の外の要素は数えない", () => {
  const empty = { label: "span「」", top: 0, bottom: 0, width: 0, height: 0, pinned: false };
  const above = box("a「上」", -80, -20);
  const below = box("a「下」", 900, 940, true);
  assert.deepEqual(insetIntrusions([empty, above, below], viewport, DEVICE.insets), []);
});
