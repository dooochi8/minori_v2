import type { DecodeResult, ImageDecoder } from "./prepare-image.js";

async function orientedBitmap(file: File): Promise<ImageBitmap> {
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch (error) {
    if (error instanceof TypeError) return createImageBitmap(file);
    throw error;
  }
}

function drawingSurface(width: number, height: number): { readonly context: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D | null; readonly release: () => void } {
  if (typeof OffscreenCanvas === "function") {
    const canvas = new OffscreenCanvas(width, height);
    return { context: canvas.getContext("2d"), release: () => { canvas.width = 0; canvas.height = 0; } };
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return { context: canvas.getContext("2d"), release: () => { canvas.width = 0; canvas.height = 0; } };
}

export function browserImageDecoder(): ImageDecoder | null {
  if (typeof createImageBitmap !== "function") return null;
  return {
    async decode(file: File): Promise<DecodeResult> {
      let bitmap: ImageBitmap;
      try {
        bitmap = await orientedBitmap(file);
      } catch {
        return { kind: "unreadable" };
      }
      return {
        kind: "decoded",
        image: {
          width: bitmap.width,
          height: bitmap.height,
          rasterize(width, height) {
            const surface = drawingSurface(width, height);
            try {
              if (surface.context === null) throw new Error("CANVAS_UNAVAILABLE");
              surface.context.imageSmoothingEnabled = true;
              surface.context.imageSmoothingQuality = "high";
              surface.context.drawImage(bitmap, 0, 0, width, height);
              const pixels = surface.context.getImageData(0, 0, width, height);
              return { width: pixels.width, height: pixels.height, data: pixels.data };
            } finally {
              surface.release();
            }
          },
          close: () => bitmap.close(),
        },
      };
    },
  };
}
