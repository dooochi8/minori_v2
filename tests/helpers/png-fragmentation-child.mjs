import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";

import { parseIllustOutput, parseNurieOutput } from "../../packages/contracts/dist/index.js";
import { pngChunk, pngHeader } from "./png.mjs";

const [feature, fragmentation] = process.argv.slice(2);
const parse = feature === "nurie" ? parseNurieOutput : parseIllustOutput;
const empty = fragmentation === "empty";
const raw = Buffer.alloc(empty ? 4 : 400000);
const compressed = deflateSync(raw, empty ? {} : { level: 0 });
const width = empty ? 1 : raw.length - 1;
const header = pngHeader(empty ? {} : { width, color: 0 });
const end = pngChunk("IEND");
const wholeIdat = pngChunk("IDAT", compressed);
const emptyIdat = pngChunk("IDAT");
const count = empty ? 430000 : compressed.length;
const byteLength = 8 + header.length + count * (empty ? 12 : 13) + (empty ? wholeIdat.length : 0) + end.length;
const bytes = Buffer.alloc(byteLength);
Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(bytes);
let offset = 8;
header.copy(bytes, offset);
offset += header.length;
// 固定256種類だけ保持し、fixture側にIDAT数に比例するobject配列を作らない。
const byteChunks = empty ? [] : Array.from({ length: 256 }, (_, byte) => pngChunk("IDAT", Buffer.from([byte])));
for (let index = 0; index < count; index += 1) {
  const chunk = empty ? emptyIdat : byteChunks[compressed[index]];
  chunk.copy(bytes, offset);
  offset += chunk.length;
}
if (empty) {
  wholeIdat.copy(bytes, offset);
  offset += wholeIdat.length;
}
end.copy(bytes, offset);
assert.equal(offset + end.length, bytes.length);
assert.equal(bytes.length <= 5 * 1024 * 1024, true);
const result = await parse(bytes.toString("base64"));
assert.equal(result.kind, "image");
assert.equal(result.image.width, width);
assert.equal(result.image.height, 1);
assert.equal(result.image.byteLength, bytes.length);
console.log(JSON.stringify({ kind: result.kind }));
