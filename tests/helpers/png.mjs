import { deflateSync } from "node:zlib";

const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

export function pngChunk(type, data = Buffer.alloc(0)) {
  const payload = Buffer.concat([Buffer.from(type), data]);
  let crc = 0xffffffff;
  for (const byte of payload) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([length, payload, checksum]);
}

export function pngHeader({ width = 1, height = 1, depth = 8, color = 2, compression = 0, filter = 0, interlace = 0 } = {}) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([depth, color, compression, filter, interlace], 8);
  return pngChunk("IHDR", header);
}

export function pngFrame(chunks) {
  return Buffer.concat([signature, ...chunks]).toString("base64");
}

export function imagePng(options = {}) {
  const { raw = Buffer.alloc(4), compressed = deflateSync(raw), parts = [compressed], before = [], after = [] } = options;
  return pngFrame([pngHeader(options), ...before, ...parts.map((part) => pngChunk("IDAT", part)), ...after, pngChunk("IEND")]);
}
