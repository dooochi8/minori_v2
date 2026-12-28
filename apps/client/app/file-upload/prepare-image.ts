import { MAX_PNG_BYTES } from "@minori/contracts";

import { abortIfRequested } from "../platform/abort.js";
import { isValidUploadName } from "./model.js";
import { encodeMinimalPng, storedPngByteLength, type PngCompression, type RgbaImage } from "./png-encoder.js";
import { readServerReadyPngSize, type PngSize } from "./png-shape.js";

export const MAX_SOURCE_IMAGE_BYTES = 30 * 1024 * 1024;
export const PNG_LONG_EDGE_STEPS = [2048, 1600, 1280, 1024, 800, 640] as const;
const JPEG_MAGIC = [0xff, 0xd8, 0xff] as const;
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47] as const;

export interface DecodedImage extends PngSize {
  readonly rasterize: (width: number, height: number) => RgbaImage;
  readonly close: () => void;
}

export type DecodeResult = { readonly kind: "decoded"; readonly image: DecodedImage } | { readonly kind: "unreadable" };

export interface ImageDecoder {
  readonly decode: (file: File) => Promise<DecodeResult>;
}

export type PrepareFailure = "empty" | "source_too_large" | "unsupported_type" | "invalid_name" | "unreadable";

export interface PreparedImage extends PngSize {
  readonly kind: "ready";
  readonly file: File;
  readonly converted: boolean;
}

export type PrepareResult = PreparedImage | { readonly kind: PrepareFailure };

type SourceFormat = "jpeg" | "png";

function startsWith(bytes: Uint8Array, magic: readonly number[]): boolean {
  return magic.every((value, index) => bytes[index] === value);
}

async function sourceFormat(file: File): Promise<SourceFormat | null> {
  if (file.type !== "" && file.type !== "image/jpeg" && file.type !== "image/png") return null;
  const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (startsWith(head, JPEG_MAGIC)) return file.type === "image/png" ? null : "jpeg";
  if (startsWith(head, PNG_MAGIC)) return file.type === "image/jpeg" ? null : "png";
  return file.type === "" ? null : file.type === "image/jpeg" ? "jpeg" : "png";
}

function pngName(name: string): string {
  return `${name.replace(/\.[^.]*$/u, "")}.png`;
}

export function fittedSize(width: number, height: number, longEdge: number): PngSize {
  const scale = Math.min(1, longEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export function candidateSizes(source: PngSize, compression: PngCompression): readonly PngSize[] {
  const unique = PNG_LONG_EDGE_STEPS.map((longEdge) => fittedSize(source.width, source.height, longEdge))
    .filter((size, index, all) => all.findIndex((other) => other.width === size.width && other.height === size.height) === index);
  if (compression === "deflate") return unique;
  const fitting = unique.findIndex((size) => storedPngByteLength(size.width, size.height) <= MAX_PNG_BYTES);
  return unique.slice(fitting);
}

async function convert(file: File, image: DecodedImage, compression: PngCompression, signal: AbortSignal): Promise<PreparedImage | null> {
  for (const size of candidateSizes(image, compression)) {
    const bytes = await encodeMinimalPng(image.rasterize(size.width, size.height), compression, signal);
    if (bytes.byteLength <= MAX_PNG_BYTES) return { kind: "ready", file: new File([bytes], pngName(file.name), { type: "image/png" }), ...size, converted: true };
  }
  return null;
}

async function prepare(file: File, decoder: ImageDecoder, compression: PngCompression, signal: AbortSignal): Promise<PrepareResult> {
  const format = await sourceFormat(file);
  abortIfRequested(signal);
  if (format === null) return { kind: "unsupported_type" };
  if (format === "png" && file.size <= MAX_PNG_BYTES) {
    const ready = await readServerReadyPngSize(new Uint8Array(await file.arrayBuffer()));
    abortIfRequested(signal);
    if (ready) return { kind: "ready", file: new File([file], pngName(file.name), { type: "image/png" }), ...ready, converted: false };
  }
  const decoded = await decoder.decode(file);
  if (decoded.kind === "unreadable") return decoded;
  try {
    abortIfRequested(signal);
    return await convert(file, decoded.image, compression, signal) ?? { kind: "unreadable" };
  } finally {
    decoded.image.close();
  }
}

export async function prepareImageForUpload(file: File, options: {
  readonly decoder: ImageDecoder;
  readonly compression: PngCompression;
  readonly signal: AbortSignal;
}): Promise<PrepareResult> {
  if (file.size < 1) return { kind: "empty" };
  if (file.size > MAX_SOURCE_IMAGE_BYTES) return { kind: "source_too_large" };
  if (!isValidUploadName(file.name)) return { kind: "invalid_name" };
  try {
    return await prepare(file, options.decoder, options.compression, options.signal);
  } catch (error) {
    if (options.signal.aborted) throw error;
    return { kind: "unreadable" };
  }
}
