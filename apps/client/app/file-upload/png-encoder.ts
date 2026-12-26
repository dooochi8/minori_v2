export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

export type Deflate = (bytes: Uint8Array) => Promise<Uint8Array<ArrayBuffer>>;

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10] as const;
const STORED_BLOCK_MAX = 65_535;
const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (CRC_TABLE[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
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

export const storedDeflate: Deflate = async (bytes) => {
  const blocks = Math.max(1, Math.ceil(bytes.length / STORED_BLOCK_MAX));
  const output = new Uint8Array(2 + blocks * 5 + bytes.length + 4);
  const view = new DataView(output.buffer);
  output[0] = 0x78;
  output[1] = 0x01;
  let offset = 2;
  for (let block = 0; block < blocks; block += 1) {
    const start = block * STORED_BLOCK_MAX;
    const length = Math.min(STORED_BLOCK_MAX, bytes.length - start);
    output[offset] = block === blocks - 1 ? 1 : 0;
    view.setUint16(offset + 1, length, true);
    view.setUint16(offset + 3, length ^ 0xffff, true);
    output.set(bytes.subarray(start, start + length), offset + 5);
    offset += 5 + length;
  }
  view.setUint32(offset, adler32(bytes));
  return output;
};

export const streamDeflate: Deflate = async (bytes) => {
  const stream = new Blob([new Uint8Array(bytes)]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
};

export function availableDeflate(): Deflate {
  return typeof CompressionStream === "function" ? streamDeflate : storedDeflate;
}

function paeth(left: number, up: number, upLeft: number): number {
  const estimate = left + up - upLeft;
  const toLeft = Math.abs(estimate - left);
  const toUp = Math.abs(estimate - up);
  const toUpLeft = Math.abs(estimate - upLeft);
  if (toLeft <= toUp && toLeft <= toUpLeft) return left;
  return toUp <= toUpLeft ? up : upLeft;
}

function filterRow(filter: number, row: Uint8Array, previous: Uint8Array, target: Uint8Array): number {
  let cost = 0;
  for (let index = 0; index < row.length; index += 1) {
    const left = index >= 4 ? row[index - 4] ?? 0 : 0;
    const up = previous[index] ?? 0;
    const upLeft = index >= 4 ? previous[index - 4] ?? 0 : 0;
    const predictor = filter === 1 ? left : filter === 2 ? up : filter === 3 ? (left + up) >>> 1 : filter === 4 ? paeth(left, up, upLeft) : 0;
    const value = ((row[index] ?? 0) - predictor) & 0xff;
    target[index] = value;
    cost += value < 128 ? value : 256 - value;
  }
  return cost;
}

function filteredScanlines(image: RgbaImage): Uint8Array {
  const stride = image.width * 4;
  const output = new Uint8Array((stride + 1) * image.height);
  const candidates = new Uint8Array(stride * 5);
  const pixels = new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength);
  let previous: Uint8Array = new Uint8Array(stride);
  for (let y = 0; y < image.height; y += 1) {
    const row = pixels.subarray(y * stride, (y + 1) * stride);
    let best = 0;
    let bestCost = Number.POSITIVE_INFINITY;
    for (let filter = 0; filter < 5; filter += 1) {
      const cost = filterRow(filter, row, previous, candidates.subarray(filter * stride, (filter + 1) * stride));
      if (cost < bestCost) {
        best = filter;
        bestCost = cost;
      }
    }
    output[y * (stride + 1)] = best;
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

export async function encodeMinimalPng(image: RgbaImage, deflate: Deflate): Promise<Uint8Array<ArrayBuffer>> {
  if (!Number.isSafeInteger(image.width) || !Number.isSafeInteger(image.height) || image.width < 1 || image.height < 1 ||
    image.data.byteLength !== image.width * image.height * 4) throw new RangeError("PNG_IMAGE_SHAPE");
  const header = new Uint8Array(13);
  const headerView = new DataView(header.buffer);
  headerView.setUint32(0, image.width);
  headerView.setUint32(4, image.height);
  header.set([8, 6, 0, 0, 0], 8);
  const parts = [Uint8Array.from(PNG_SIGNATURE), chunk("IHDR", header), chunk("IDAT", await deflate(filteredScanlines(image))), chunk("IEND", new Uint8Array(0))];
  const output = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

export function isMinimalRgbaPng(bytes: Uint8Array): { readonly width: number; readonly height: number } | null {
  if (bytes.length < 57 || PNG_SIGNATURE.some((value, index) => bytes[index] !== value)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = PNG_SIGNATURE.length;
  let size: { width: number; height: number } | null = null;
  let sawData = false;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (offset + 12 + length > bytes.length) return null;
    if (size === null) {
      if (type !== "IHDR" || length !== 13) return null;
      const data = bytes.subarray(offset + 8, offset + 21);
      if (data[8] !== 8 || data[9] !== 6 || data[10] !== 0 || data[11] !== 0 || data[12] !== 0) return null;
      size = { width: view.getUint32(offset + 8), height: view.getUint32(offset + 12) };
      if (size.width < 1 || size.height < 1) return null;
    } else if (type === "IDAT") {
      sawData = true;
    } else if (type === "IEND") {
      return length === 0 && sawData && offset + 12 === bytes.length ? size : null;
    } else {
      return null;
    }
    offset += 12 + length;
  }
  return null;
}
