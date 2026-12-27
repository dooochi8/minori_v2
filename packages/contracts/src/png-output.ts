export const PNG_MAX_BYTES = 5 * 1024 * 1024;
export const PNG_BASE64_MAX_LENGTH = Math.ceil(PNG_MAX_BYTES / 3) * 4;

const MAX_INFLATED_BYTES = 40 * 1024 * 1024;
const INPUT_SLICE_BYTES = 1024;
const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10] as const;
const ADAM7 = [
  [0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4],
  [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2],
] as const;

interface Scanlines {
  readonly rowBytes: number;
  readonly rows: number;
}

interface PngData {
  readonly width: number;
  readonly height: number;
  readonly passes: readonly Scanlines[];
  readonly inflatedBytes: number;
  readonly idat: Uint8Array<ArrayBuffer>;
}

interface PngImage {
  readonly pngBase64: string;
  readonly byteLength: number;
  readonly width: number;
  readonly height: number;
}

type PngOutputParse =
  | { readonly kind: "image"; readonly image: PngImage }
  | { readonly kind: "empty" }
  | { readonly kind: "schema_invalid" };

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function byteAt(bytes: Uint8Array, offset: number): number {
  return bytes[offset] ?? Number.NaN;
}

function uint32(bytes: Uint8Array, offset: number): number {
  return byteAt(bytes, offset) * 0x1000000 + byteAt(bytes, offset + 1) * 0x10000
    + byteAt(bytes, offset + 2) * 0x100 + byteAt(bytes, offset + 3);
}

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crcTable[(crc ^ byte) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function decodeBase64(value: string): Uint8Array<ArrayBuffer> | null {
  if (value.length % 4 !== 0 || value.length > PNG_BASE64_MAX_LENGTH) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/u.test(value)) return null;
  try {
    const binary = atob(value);
    if (binary.length === 0 || binary.length > PNG_MAX_BYTES) return null;
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes;
  } catch {
    return null;
  }
}

function scanlines(width: number, height: number, depth: number, color: number, interlace: number): readonly Scanlines[] | null {
  let channels: number;
  switch (color) {
    case 0:
      if (![1, 2, 4, 8, 16].includes(depth)) return null;
      channels = 1;
      break;
    case 3:
      if (![1, 2, 4, 8].includes(depth)) return null;
      channels = 1;
      break;
    case 2:
    case 4:
    case 6:
      if (depth !== 8 && depth !== 16) return null;
      channels = color === 2 ? 3 : color === 4 ? 2 : 4;
      break;
    default:
      return null;
  }
  const passes: Scanlines[] = [];
  const pattern = interlace === 0 ? [[0, 0, 1, 1] as const] : ADAM7;
  for (const [x, y, dx, dy] of pattern) {
    const columns = Math.max(0, Math.ceil((width - x) / dx));
    const rows = Math.max(0, Math.ceil((height - y) / dy));
    if (columns > 0 && rows > 0) {
      passes.push({ rowBytes: 1 + Math.ceil(columns * channels * depth / 8), rows });
    }
  }
  return passes;
}

function pngData(bytes: Uint8Array<ArrayBuffer>): PngData | null {
  if (!SIGNATURE.every((byte, index) => bytes[index] === byte)) return null;
  let offset = SIGNATURE.length;
  let width = 0;
  let height = 0;
  let depth = 0;
  let color = 0;
  let passes: readonly Scanlines[] = [];
  let inflatedBytes = 0;
  let palette = false;
  let imageBytes = 0;
  let sawIdat = false;
  let idatEnded = false;
  const idat = new Uint8Array(bytes.length);
  while (offset < bytes.length) {
    if (offset + 12 > bytes.length) return null;
    const length = uint32(bytes, offset);
    const dataStart = offset + 8;
    const crcStart = dataStart + length;
    if (length > 0x7fffffff || crcStart + 4 > bytes.length) return null;
    const type = String.fromCharCode(...bytes.subarray(offset + 4, dataStart));
    if (!/^[A-Za-z]{2}[A-Z][A-Za-z]$/u.test(type)) return null;
    if (crc32(bytes.subarray(offset + 4, crcStart)) !== uint32(bytes, crcStart)) return null;
    if (offset === SIGNATURE.length && type !== "IHDR") return null;
    if (type !== "IDAT" && sawIdat) idatEnded = true;
    switch (type) {
      case "IHDR": {
        if (length !== 13 || offset !== SIGNATURE.length) return null;
        width = uint32(bytes, dataStart);
        height = uint32(bytes, dataStart + 4);
        depth = byteAt(bytes, dataStart + 8);
        color = byteAt(bytes, dataStart + 9);
        const interlace = byteAt(bytes, dataStart + 12);
        if (width === 0 || height === 0 || width > 0x7fffffff || height > 0x7fffffff) return null;
        if (bytes[dataStart + 10] !== 0 || bytes[dataStart + 11] !== 0 || interlace > 1) return null;
        const layout = scanlines(width, height, depth, color, interlace);
        if (layout === null) return null;
        passes = layout;
        inflatedBytes = passes.reduce((total, pass) => total + pass.rowBytes * pass.rows, 0);
        if (!Number.isSafeInteger(inflatedBytes) || inflatedBytes > MAX_INFLATED_BYTES) return null;
        break;
      }
      case "PLTE":
        if (palette || sawIdat || color === 0 || color === 4) return null;
        if (length === 0 || length % 3 !== 0 || length > 768) return null;
        if (color === 3 && length / 3 > 2 ** depth) return null;
        palette = true;
        break;
      case "IDAT":
        if (idatEnded || (color === 3 && !palette)) return null;
        sawIdat = true;
        idat.set(bytes.subarray(dataStart, crcStart), imageBytes);
        imageBytes += length;
        break;
      case "IEND":
        if (length !== 0 || imageBytes === 0 || crcStart + 4 !== bytes.length) return null;
        return { width, height, passes, inflatedBytes, idat: idat.subarray(0, imageBytes) };
      default:
        if (type.charAt(0) === type.charAt(0).toUpperCase()) return null;
    }
    offset = crcStart + 4;
  }
  return null;
}

async function validImageData(data: PngData): Promise<boolean> {
  const stream = new DecompressionStream("deflate");
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  const producer = (async () => {
    try {
      for (let offset = 0; offset < data.idat.length; offset += INPUT_SLICE_BYTES) {
        await writer.ready;
        await writer.write(data.idat.subarray(offset, offset + INPUT_SLICE_BYTES));
      }
      await writer.close();
      return true;
    } catch {
      return false;
    }
  })();
  let valid = false;
  let total = 0;
  let passIndex = 0;
  let row = 0;
  let rowOffset = 0;
  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      total += result.value.length;
      if (total > data.inflatedBytes) return false;
      let offset = 0;
      while (offset < result.value.length) {
        const pass = data.passes[passIndex];
        if (pass === undefined) return false;
        if (rowOffset === 0 && byteAt(result.value, offset) > 4) return false;
        const length = Math.min(pass.rowBytes - rowOffset, result.value.length - offset);
        rowOffset += length;
        offset += length;
        if (rowOffset === pass.rowBytes) {
          rowOffset = 0;
          row += 1;
          if (row === pass.rows) {
            passIndex += 1;
            row = 0;
          }
        }
      }
    }
    valid = total === data.inflatedBytes && await producer;
    return valid;
  } catch {
    return false;
  } finally {
    if (!valid) await Promise.allSettled([reader.cancel(), writer.abort()]);
    await producer;
    reader.releaseLock();
    writer.releaseLock();
  }
}

export async function parsePngOutput(value: string): Promise<PngOutputParse> {
  if (value.trim().length === 0) return { kind: "empty" };
  if (value !== value.trim()) return { kind: "schema_invalid" };
  const bytes = decodeBase64(value);
  if (bytes === null) return { kind: "schema_invalid" };
  const data = pngData(bytes);
  if (data === null || !await validImageData(data)) return { kind: "schema_invalid" };
  return {
    kind: "image",
    image: { pngBase64: value, byteLength: bytes.length, width: data.width, height: data.height },
  };
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

function joinBytes(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const joined = new Uint8Array(parts.reduce((total, part) => total + part.byteLength, 0));
  let offset = 0;
  for (const part of parts) {
    joined.set(part, offset);
    offset += part.byteLength;
  }
  return joined;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array<ArrayBuffer> {
  const typed = joinBytes([new TextEncoder().encode(type), data]);
  const frame = new Uint8Array(12 + data.byteLength);
  const view = new DataView(frame.buffer);
  view.setUint32(0, data.byteLength);
  frame.set(typed, 4);
  view.setUint32(8 + data.byteLength, crc32(typed));
  return frame;
}

async function zlibDeflate(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const compressed = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate"));
  return new Uint8Array(await new Response(compressed).arrayBuffer());
}

function encodeBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export async function encodeWhitePngBase64(width: number, height: number): Promise<string> {
  const header = new Uint8Array(13);
  const view = new DataView(header.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  header[8] = 8;
  header[9] = 2;
  const rowLength = 1 + width * 3;
  const pixels = new Uint8Array(rowLength * height).fill(255);
  for (let row = 0; row < height; row += 1) pixels[row * rowLength] = 0;
  return encodeBase64(joinBytes([
    new Uint8Array(PNG_SIGNATURE),
    pngChunk("IHDR", header),
    pngChunk("IDAT", await zlibDeflate(pixels)),
    pngChunk("IEND", new Uint8Array(0)),
  ]));
}
