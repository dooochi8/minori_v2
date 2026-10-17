import assert from "node:assert/strict";
import test from "node:test";
import { deflateSync } from "node:zlib";

import { parseIllustOutput, parseNurieOutput } from "../packages/contracts/dist/index.js";
import { imagePng, pngChunk, pngFrame, pngHeader } from "./helpers/png.mjs";

const formats = [[0, [1, 2, 4, 8, 16], 1], [2, [8, 16], 3], [3, [1, 2, 4, 8], 1], [4, [8, 16], 2], [6, [8, 16], 4]];
const adam7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];

for (const [name, parse] of [["ぬりえ", parseNurieOutput], ["イラスト", parseIllustOutput]]) {
  test(`${name}: 合法な全color/depthとAdam7の空passを受理する`, async () => {
    for (const [color, depths, channels] of formats) {
      for (const depth of depths) {
        for (const interlace of [0, 1]) {
          for (const [width, height] of [[1, 1], [3, 5], [9, 10]]) {
            const rows = [];
            const passes = interlace ? adam7 : [[0, 0, 1, 1]];
            let filter = 0;
            for (const [x, y, dx, dy] of passes) {
              const columns = Math.max(0, Math.ceil((width - x) / dx));
              const count = Math.max(0, Math.ceil((height - y) / dy));
              if (!columns || !count) continue;
              for (let row = 0; row < count; row += 1) {
                const bytes = Buffer.alloc(1 + Math.ceil(columns * channels * depth / 8));
                bytes[0] = filter++ % 5;
                rows.push(bytes);
              }
            }
            const png = imagePng({ width, height, depth, color, interlace, raw: Buffer.concat(rows), before: color === 3 ? [pngChunk("PLTE", Buffer.alloc(3))] : [] });
            const result = await parse(png);
            assert.equal(result.kind, "image", `${color}/${depth}/${interlace}/${width}x${height}`);
            assert.equal(result.image.width, width);
            assert.equal(result.image.height, height);
          }
        }
      }
    }
  });

  test(`${name}: 分割IDATと合法なancillary、任意PLTEを受理する`, async () => {
    const compressed = deflateSync(Buffer.alloc(4));
    const png = imagePng({ parts: [compressed.subarray(0, 1), Buffer.alloc(0), compressed.subarray(1, 5), compressed.subarray(5)], before: [pngChunk("tEXt", Buffer.from("title\0sample")), pngChunk("PLTE", Buffer.alloc(6))], after: [pngChunk("tEXt", Buffer.from("note\0end"))] });
    assert.equal((await parse(png)).kind, "image");
  });

  test(`${name}: IDATの切断・checksum・余剰・連結zlibを拒否する`, { timeout: 10000 }, async () => {
    const compressed = deflateSync(Buffer.alloc(4));
    const checksum = Buffer.from(compressed);
    checksum[checksum.length - 1] ^= 1;
    for (const bytes of [Buffer.from([1, 2, 3]), compressed.subarray(0, -1), compressed.subarray(0, 3), checksum, Buffer.concat([compressed, Buffer.from([0])]), Buffer.concat([compressed, compressed])]) {
      assert.deepEqual(await parse(imagePng({ compressed: bytes })), { kind: "schema_invalid" });
    }
  });

  test(`${name}: 展開した行の不足・余剰・不正filterと過剰展開を拒否する`, { timeout: 10000 }, async () => {
    const cases = [
      { raw: Buffer.alloc(3) }, { raw: Buffer.alloc(5) }, { raw: Buffer.from([5, 0, 0, 0]) },
      { height: 2, raw: Buffer.from([0, 0, 0, 0, 255, 0, 0, 0]) },
      { width: 1, height: 2, interlace: 1, raw: Buffer.from([0, 0, 0, 0, 5, 0, 0, 0]) },
      { raw: Buffer.alloc(2 * 1024 * 1024) },
    ];
    for (const options of cases) assert.deepEqual(await parse(imagePng(options)), { kind: "schema_invalid" });
  });

  test(`${name}: 不正IHDRと40MiBを超える期待展開長を拒否する`, async () => {
    for (const options of [{ width: 0 }, { height: 0 }, { width: 0x80000000 }, { height: 0x80000000 }, { color: 1 }, { color: 5 }, { color: 2, depth: 4 }, { color: 3, depth: 16 }, { color: 0, depth: 3 }, { compression: 1 }, { filter: 1 }, { interlace: 2 }, { width: 3495253, height: 5 }, { width: 0x7fffffff, height: 0x7fffffff, color: 6, depth: 16 }]) {
      assert.deepEqual(await parse(imagePng(options)), { kind: "schema_invalid" }, JSON.stringify(options));
    }
  });

  test(`${name}: 40MiBちょうどの期待展開長を受理する`, { timeout: 10000 }, async () => {
    assert.equal((await parse(imagePng({ width: 3495253, height: 4, raw: Buffer.alloc(40 * 1024 * 1024) }))).kind, "image");
  });

  test(`${name}: critical chunkの未知・順序・indexed PLTE不正を拒否する`, async () => {
    const idat = pngChunk("IDAT", deflateSync(Buffer.alloc(4)));
    const end = pngChunk("IEND");
    const header = pngHeader();
    const palette = pngChunk("PLTE", Buffer.alloc(3));
    const cases = [
      [idat, header, end], [header, header, idat, end], [header, pngChunk("ABCD"), idat, end],
      [header, pngChunk("abcd"), idat, end], [header, idat, pngChunk("tEXt"), idat, end],
      [header, idat, palette, end], [header, palette, palette, idat, end],
      [header, pngChunk("PLTE", Buffer.alloc(4)), idat, end],
      [pngHeader({ color: 0 }), palette, idat, end],
      [pngHeader({ color: 3 }), idat, end],
      [pngHeader({ color: 3, depth: 1 }), pngChunk("PLTE", Buffer.alloc(9)), idat, end],
      [header, idat, end, pngChunk("tEXt")], [header, idat],
    ];
    for (const chunks of cases) assert.deepEqual(await parse(pngFrame(chunks)), { kind: "schema_invalid" });
  });
}
