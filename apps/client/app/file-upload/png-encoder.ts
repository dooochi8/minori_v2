import { crc32 } from "@minori/contracts";

import { yieldUnlessAborted } from "../platform/abort.js";

export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

export type PngCompression = "deflate" | "stored";

export const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10] as const;
const STORED_BLOCK_MAX = 65_535;
const STORED_BLOCK_HEADER = 5;
const ZLIB_HEADER_AND_CHECKSUM = 6;
const PNG_FRAME_BYTES = PNG_SIGNATURE.length + (12 + 13) + 12 + 12;
const ROWS_PER_YIELD = 32;

enum RowFilter { None, Sub, Up, Average, Paeth }
const ADAPTIVE_FILTERS = [RowFilter.None, RowFilter.Sub, RowFilter.Up, RowFilter.Average, RowFilter.Paeth] as const;

export function availablePngCompression(): PngCompression {
  return typeof CompressionStream === "function" ? "deflate" : "stored";
}

export function storedPngByteLength(width: number, height: number): number {
  const scanlines = (width * 4 + 1) * height;
  return PNG_FRAME_BYTES + ZLIB_HEADER_AND_CHECKSUM + Math.max(1, Math.ceil(scanlines / STORED_BLOCK_MAX)) * STORED_BLOCK_HEADER + scanlines;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let offset = 0; offset < bytes.length; offset += 5552) {
    const end = Math.min(offset + 5552, bytes.length);
    for (let index = offset; index < end; index += 1) {
      a += bytes[index] ?? 0;
      b += a;
    }
    a %= 65_521;
    b %= 65_521;
  }
  return ((b << 16) | a) >>> 0;
}

function storedZlib(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const blocks = Math.max(1, Math.ceil(bytes.length / STORED_BLOCK_MAX));
  const output = new Uint8Array(ZLIB_HEADER_AND_CHECKSUM + blocks * STORED_BLOCK_HEADER + bytes.length);
  const view = new DataView(output.buffer);
  output.set([0x78, 0x01]);
  let offset = 2;
  for (let block = 0; block < blocks; block += 1) {
    const start = block * STORED_BLOCK_MAX;
    const length = Math.min(STORED_BLOCK_MAX, bytes.length - start);
    output[offset] = block === blocks - 1 ? 1 : 0;
    view.setUint16(offset + 1, length, true);
    view.setUint16(offset + 3, length ^ 0xffff, true);
    output.set(bytes.subarray(start, start + length), offset + STORED_BLOCK_HEADER);
    offset += STORED_BLOCK_HEADER + length;
  }
  view.setUint32(offset, adler32(bytes));
  return output;
}

async function deflateZlib(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function paeth(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft;
  const toLeft = Math.abs(estimate - left);
  const toUp = Math.abs(estimate - up);
  const toUpLeft = Math.abs(estimate - upLeft);
  if (toLeft <= toUp && toLeft <= toUpLeft) return left;
  return toUp <= toUpLeft ? up : upLeft;
}

const PREDICTORS: Record<RowFilter, (left: number, up: number, upLeft: number) => number> = {
  [RowFilter.None]: () => 0,
  [RowFilter.Sub]: (left) => left,
  [RowFilter.Up]: (_left, up) => up,
  [RowFilter.Average]: (left, up) => (left + up) >>> 1,
  [RowFilter.Paeth]: paeth,
};

function filterRow(filter: RowFilter, row: Uint8Array, previous: Uint8Array, target: Uint8Array): number {
  const predict = PREDICTORS[filter];
  let cost = 0;
  for (let index = 0; index < row.length; index += 1) {
    const left = index >= 4 ? row[index - 4] ?? 0 : 0;
    const upLeft = index >= 4 ? previous[index - 4] ?? 0 : 0;
    const value = ((row[index] ?? 0) - predict(left, previous[index] ?? 0, upLeft)) & 0xff;
    target[index] = value;
    cost += value < 128 ? value : 256 - value;
  }
  return cost;
}

async function filteredScanlines(image: RgbaImage, filters: readonly RowFilter[], signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  const stride = image.width * 4;
  const output = new Uint8Array((stride + 1) * image.height);
  const candidates = new Uint8Array(stride * filters.length);
  const pixels = new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength);
  let previous: Uint8Array = new Uint8Array(stride);
  for (let y = 0; y < image.height; y += 1) {
    if (y % ROWS_PER_YIELD === 0) await yieldUnlessAborted(signal);
    const row = pixels.subarray(y * stride, (y + 1) * stride);
    let best = 0;
    let bestCost = Number.POSITIVE_INFINITY;
    for (const [index, filter] of filters.entries()) {
      const cost = filterRow(filter, row, previous, candidates.subarray(index * stride, (index + 1) * stride));
      if (cost < bestCost) {
        best = index;
        bestCost = cost;
      }
    }
    output[y * (stride + 1)] = filters[best] ?? RowFilter.None;
    output.set(candidates.subarray(best * stride, (best + 1) * stride), y * (stride + 1) + 1);
    previous = row;
  }
  return output;
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const output = new Uint8Array(12 + data.length);
  const view = new DataView(output.buffer);
  view.setUint32(0, data.length);
  for (let index = 0; index < 4; index += 1) output[4 + index] = type.charCodeAt(index);
  output.set(data, 8);
  view.setUint32(8 + data.length, crc32(output.subarray(4, 8 + data.length)));
  return output;
}

export async function encodeMinimalPng(image: RgbaImage, compression: PngCompression, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  if (!Number.isSafeInteger(image.width) || !Number.isSafeInteger(image.height) || image.width < 1 || image.height < 1 ||
    image.data.byteLength !== image.width * image.height * 4) throw new RangeError("PNG_IMAGE_SHAPE");
  const header = new Uint8Array(13);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(0, image.width);
  headerView.setUint32(4, image.height);
  header.set([8, 6, 0, 0, 0], 8);
  const scanlines = await filteredScanlines(image, compression === "stored" ? [RowFilter.None] : ADAPTIVE_FILTERS, signal);
  const compressed = compression === "stored" ? storedZlib(scanlines) : await deflateZlib(scanlines);
  await yieldUnlessAborted(signal);
  const parts = [Uint8Array.from(PNG_SIGNATURE), chunk("IHDR", header), chunk("IDAT", compressed), chunk("IEND", new Uint8Array(0))];
  const output = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}
