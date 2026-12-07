import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { DEVICES, insetIntrusions } from "../.agents/skills/verify/scenarios/safe-area.mjs";

const root = await readFile(new URL("../apps/client/app/root.tsx", import.meta.url), "utf8");

const [portrait, landscape] = DEVICES;
const box = (label, { top, bottom, left = 20, right = 120, pinned = false }) => ({ label, top, bottom, left, right, width: right - left, height: bottom - top, pinned });

test("iOS の WebView でセーフエリアの値を受け取れるように viewport-fit=cover を宣言する", () => {
  const meta = root.match(/<meta\s+name="viewport"\s+content="([^"]+)"/u);
  assert.ok(meta, "viewport の meta がない");
  const tokens = new Set(meta[1].split(",").map((part) => part.trim()));
  for (const token of ["width=device-width", "initial-scale=1", "viewport-fit=cover"]) assert.ok(tokens.has(token), `${token} がない`);
});

const edgesByLabel = (intrusions) => intrusions.map(({ label, edges }) => [label, edges]);

test("縦向きで上のセーフエリアに入る表示を重なりとして数える", () => {
  const found = insetIntrusions([box("a「minori」", { top: 34, bottom: 60 }), box("h1「おかえり」", { top: 62, bottom: 100 })], portrait);
  assert.deepEqual(edgesByLabel(found), [["a「minori」", ["top"]]]);
});

test("下のセーフエリアは固定表示だけを数え、スクロールで届く本文は数えない", () => {
  const found = insetIntrusions([
    box("p「本文」", { top: 800, bottom: 900 }),
    box("a「ホーム」", { top: 780, bottom: 850, pinned: true }),
    box("a「設定」", { top: 760, bottom: 840, pinned: true }),
  ], portrait);
  assert.deepEqual(edgesByLabel(found), [["a「ホーム」", ["bottom"]]]);
});

test("横向きで左右のセーフエリアに入る表示を数える", () => {
  const found = insetIntrusions([
    box("h1「左」", { top: 10, bottom: 40, left: 40, right: 300 }),
    box("p「右」", { top: 10, bottom: 40, left: 500, right: 830 }),
    box("p「内側」", { top: 10, bottom: 40, left: 62, right: 812 }),
  ], landscape);
  assert.deepEqual(edgesByLabel(found), [["h1「左」", ["left"]], ["p「右」", ["right"]]]);
});

test("境界から0.5px以内の小数のずれは重なりにしない", () => {
  const found = insetIntrusions([
    box("a「端」", { top: 61.6, bottom: 840.4, pinned: true }),
    box("a「越え」", { top: 61.4, bottom: 841, pinned: true }),
  ], portrait);
  assert.deepEqual(edgesByLabel(found), [["a「越え」", ["top", "bottom"]]]);
});

test("大きさのない要素と画面の外の要素は数えない", () => {
  const empty = { label: "span「」", top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, pinned: false };
  const above = box("a「上」", { top: -80, bottom: -20 });
  const below = box("a「下」", { top: 900, bottom: 940, pinned: true });
  assert.deepEqual(insetIntrusions([empty, above, below], portrait), []);
});
