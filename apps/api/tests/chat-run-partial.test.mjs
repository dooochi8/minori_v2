import assert from "node:assert/strict";
import test from "node:test";

import fc from "fast-check";

import { fuzzOptions } from "../../../tests/helpers/fuzz-runs.mjs";
import { parseCursor, readPartial } from "../dist/transport/chat-run/partial.js";

const wellFormed = (text) => text.isWellFormed();

test("どこで区切って書かれ、いつ取りに来ても、続きをつなぐと元の文章に戻り、絵文字の途中では切らない", () => {
  fc.assert(fc.property(
    fc.array(fc.constantFrom("あ", "a", "🌱", "👩‍🏫", "𠮟", "\n"), { maxLength: 30 }).map((characters) => characters.join("")),
    fc.array(fc.nat(60), { maxLength: 20 }),
    (reply, writtenLengths) => {
      let received = "";
      for (const length of [...writtenLengths.sort((left, right) => left - right), reply.length]) {
        const part = readPartial(reply.slice(0, length), received.length);
        assert.equal(part.kind, "ok");
        assert.ok(wellFormed(part.text));
        received += part.text;
        assert.equal(part.nextCursor, received.length);
      }
      assert.equal(received, reply);
    },
  ), fuzzOptions({ numRuns: 500 }));
});

test("いまある文章より先の位置と、絵文字の途中の位置は、続きを返さない", () => {
  assert.deepEqual(readPartial("あい", 3), { kind: "unusable_cursor" });
  assert.deepEqual(readPartial("あ🌱い", 2), { kind: "unusable_cursor" });
  assert.deepEqual(readPartial("あ🌱い", 1), { kind: "ok", text: "🌱い", nextCursor: 4 });
  assert.deepEqual(readPartial("", 0), { kind: "ok", text: "", nextCursor: 0 });
});

test("位置は0以上の整数の書き方だけを受け取る", () => {
  assert.deepEqual(["0", "7", "120"].map(parseCursor), [0, 7, 120]);
  for (const value of [null, "", "-1", "01", "1.5", "1e3", " 1", "9999999999"]) assert.equal(parseCursor(value), null, String(value));
});
