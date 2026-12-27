import { MAX_PNG_DECODED_BYTES, crc32 } from "@minori/contracts";

import { PNG_SIGNATURE } from "./png-encoder.js";

export interface PngSize {
  readonly width: number;
  readonly height: number;
}

export function decodedPngByteLength(width: number, height: number): number {
  return (width * 4 + 1) * height;
}

function minimalStructure(bytes: Uint8Array): { readonly size: PngSize; readonly data: readonly Uint8Array[] } | null {
  if (bytes.length < 57 || PNG_SIGNATURE.some((value, index) => bytes[index] !== value)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const data: Uint8Array[] = [];
  let size: PngSize | null = null;
  for (let offset = PNG_SIGNATURE.length; offset + 12 <= bytes.length;) {
    const length = view.getUint32(offset);
    if (offset + 12 + length > bytes.length) return null;
    if (crc32(bytes.subarray(offset + 4, offset + 8 + length)) !== view.getUint32(offset + 8 + length)) return null;
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    const body = bytes.subarray(offset + 8, offset + 8 + length);
    if (size === null) {
      if (type !== "IHDR" || length !== 13 || body[8] !== 8 || body[9] !== 6 || body[10] !== 0 || body[11] !== 0 || body[12] !== 0) return null;
      size = { width: view.getUint32(offset + 8), height: view.getUint32(offset + 12) };
      if (size.width < 1 || size.height < 1 || decodedPngByteLength(size.width, size.height) > MAX_PNG_DECODED_BYTES) return null;
    } else if (type === "IDAT") {
      data.push(body);
    } else if (type === "IEND") {
      return length === 0 && data.length > 0 && offset + 12 === bytes.length ? { size, data } : null;
    } else {
      return null;
    }
    offset += 12 + length;
  }
  return null;
}

async function inflatedScanlinesMatch(data: readonly Uint8Array[], size: PngSize): Promise<boolean> {
  if (typeof DecompressionStream !== "function") return false;
  const expected = decodedPngByteLength(size.width, size.height);
  try {
    const stream = new Blob(data.map((part) => new Uint8Array(part))).stream().pipeThrough(new DecompressionStream("deflate"));
    const reader = stream.getReader();
    const scanlines = new Uint8Array(expected);
    let received = 0;
    for (let next = await reader.read(); !next.done; next = await reader.read()) {
      if (received + next.value.length > expected) {
        await reader.cancel();
        return false;
      }
      scanlines.set(next.value, received);
      received += next.value.length;
    }
    if (received !== expected) return false;
    const stride = size.width * 4 + 1;
    for (let row = 0; row < size.height; row += 1) if ((scanlines[row * stride] ?? 5) > 4) return false;
    return true;
  } catch {
    return false;
  }
}

export async function readServerReadyPngSize(bytes: Uint8Array): Promise<PngSize | null> {
  const structure = minimalStructure(bytes);
  if (structure === null) return null;
  return await inflatedScanlinesMatch(structure.data, structure.size) ? structure.size : null;
}
