import { CORE6_IMAGE_OUTPUT } from "@minori/contracts";

import type { GeminiImageAdapterOptions } from "./gemini-image-adapter.js";

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];
const RGB_BYTES_PER_PIXEL = 3;

function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) === 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function concat(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const joined = new Uint8Array(parts.reduce((total, part) => total + part.byteLength, 0));
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.byteLength;
  }
  return joined;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const typed = concat([new TextEncoder().encode(type), data]);
  const frame = new Uint8Array(12 + data.byteLength);
  const view = new DataView(frame.buffer);
  view.setUint32(0, data.byteLength);
  frame.set(typed, 4);
  view.setUint32(8 + data.byteLength, crc32(typed));
  return frame;
}

async function deflate(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const compressed = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(compressed).arrayBuffer());
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function whitePngBase64(width: number, height: number): Promise<string> {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8;
  header[9] = 2;
  const rowLength = 1 + width * RGB_BYTES_PER_PIXEL;
  const pixels = new Uint8Array(rowLength * height).fill(255);
  for (let row = 0; row < height; row += 1) pixels[row * rowLength] = 0;
  return toBase64(concat([
    new Uint8Array(PNG_SIGNATURE),
    pngChunk("IHDR", header),
    pngChunk("IDAT", await deflate(pixels)),
    pngChunk("IEND", new Uint8Array(0)),
  ]));
}

let syntheticImage: Promise<string> | undefined;

export const syntheticGeminiImageFetch: GeminiImageAdapterOptions["fetch"] = async (_url, init) => {
  if (init.signal?.aborted === true) throw new DOMException("aborted", "AbortError");
  syntheticImage ??= whitePngBase64(CORE6_IMAGE_OUTPUT.width, CORE6_IMAGE_OUTPUT.height);
  return Response.json({
    responseId: `synthetic-image-${crypto.randomUUID()}`,
    candidates: [{
      finishReason: "STOP",
      content: { role: "model", parts: [{ inlineData: { mimeType: "image/png", data: await syntheticImage } }] },
    }],
  });
};
