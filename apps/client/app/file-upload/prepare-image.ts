import { MAX_PNG_BYTES } from "@minori/contracts";

import { encodeMinimalPng, isMinimalRgbaPng, type Deflate, type RgbaImage } from "./png-encoder.js";

export const MAX_SOURCE_IMAGE_BYTES = 30 * 1024 * 1024;
export const PNG_LONG_EDGE_STEPS = [2048, 1600, 1280, 1024, 800, 640] as const;
const SERVER_DECODED_LIMIT = MAX_PNG_BYTES * 8;
const SOURCE_TYPES = { "image/png": /\.png$/iu, "image/jpeg": /\.jpe?g$/iu } as const;

export interface DecodedImage {
  readonly width: number;
  readonly height: number;
  readonly rasterize: (width: number, height: number) => RgbaImage;
  readonly close: () => void;
}

export type DecodeResult = { readonly kind: "decoded"; readonly image: DecodedImage } | { readonly kind: "unreadable" };

export interface ImageDecoder {
  readonly decode: (file: File) => Promise<DecodeResult>;
}

export type PrepareFailure = "empty" | "source_too_large" | "unsupported_type" | "invalid_name" | "unsupported_device" | "unreadable";

export interface PreparedImage {
  readonly kind: "ready";
  readonly file: File;
  readonly width: number;
  readonly height: number;
  readonly converted: boolean;
}

export type PrepareResult = PreparedImage | { readonly kind: PrepareFailure };

function sourceType(file: File): keyof typeof SOURCE_TYPES | null {
  if (file.type === "image/png" || file.type === "image/jpeg") return SOURCE_TYPES[file.type].test(file.name) ? file.type : null;
  return null;
}

function validName(name: string): boolean {
  return name.length <= 256 && !/[/\\]/u.test(name) && name.trim() === name &&
    ![...name].some((character) => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);
}

function pngName(name: string): string {
  return `${name.replace(/\.[^.]*$/u, "")}.png`;
}

function withinServerDecodeLimit(width: number, height: number): boolean {
  return (width * 4 + 1) * height <= SERVER_DECODED_LIMIT;
}

export function fittedSize(width: number, height: number, longEdge: number): { readonly width: number; readonly height: number } {
  const scale = Math.min(1, longEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export async function prepareImageForUpload(file: File, options: {
  readonly decoder: ImageDecoder | null;
  readonly deflate: Deflate;
  readonly signal: AbortSignal;
}): Promise<PrepareResult> {
  const { decoder, deflate, signal } = options;
  if (file.size < 1) return { kind: "empty" };
  if (file.size > MAX_SOURCE_IMAGE_BYTES) return { kind: "source_too_large" };
  const type = sourceType(file);
  if (type === null) return { kind: "unsupported_type" };
  if (!validName(file.name)) return { kind: "invalid_name" };
  if (type === "image/png" && file.size <= MAX_PNG_BYTES) {
    const minimal = isMinimalRgbaPng(new Uint8Array(await file.arrayBuffer()));
    signal.throwIfAborted();
    if (minimal && withinServerDecodeLimit(minimal.width, minimal.height)) {
      return { kind: "ready", file: new File([file], pngName(file.name), { type: "image/png" }), ...minimal, converted: false };
    }
  }
  if (decoder === null) return { kind: "unsupported_device" };
  try {
    return await convertToMinimalPng(file, await decoder.decode(file), deflate, signal);
  } catch (error) {
    if (signal.aborted) throw error;
    return { kind: "unreadable" };
  }
}

async function convertToMinimalPng(file: File, decoded: DecodeResult, deflate: Deflate, signal: AbortSignal): Promise<PrepareResult> {
  if (decoded.kind === "unreadable") return decoded;
  const { image } = decoded;
  try {
    signal.throwIfAborted();
    if (image.width < 1 || image.height < 1) return { kind: "unreadable" };
    const sizes = PNG_LONG_EDGE_STEPS.map((longEdge) => fittedSize(image.width, image.height, longEdge))
      .filter((size, index, all) => all.findIndex((other) => other.width === size.width && other.height === size.height) === index);
    for (const [index, size] of sizes.entries()) {
      const bytes = await encodeMinimalPng(image.rasterize(size.width, size.height), deflate);
      signal.throwIfAborted();
      if (bytes.byteLength <= MAX_PNG_BYTES || index === sizes.length - 1) {
        return { kind: "ready", file: new File([bytes], pngName(file.name), { type: "image/png" }), ...size, converted: true };
      }
    }
    return { kind: "unreadable" };
  } finally {
    image.close();
  }
}
