import type { DecodeResult, ImageDecoder } from "./prepare-image.js";

function rasterize(source: HTMLImageElement, width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  try {
    const context = canvas.getContext("2d");
    if (context === null) throw new Error("CANVAS_UNAVAILABLE");
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = "high";
    context.drawImage(source, 0, 0, width, height);
    const pixels = context.getImageData(0, 0, width, height);
    return { width: pixels.width, height: pixels.height, data: pixels.data };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export const browserImageDecoder: ImageDecoder = {
  async decode(file: File): Promise<DecodeResult> {
    const url = URL.createObjectURL(file);
    const element = new Image();
    const close = () => {
      element.removeAttribute("src");
      URL.revokeObjectURL(url);
    };
    try {
      element.decoding = "async";
      element.src = url;
      await element.decode();
    } catch {
      close();
      return { kind: "unreadable" };
    }
    if (element.naturalWidth < 1 || element.naturalHeight < 1) {
      close();
      return { kind: "unreadable" };
    }
    return {
      kind: "decoded",
      image: {
        width: element.naturalWidth,
        height: element.naturalHeight,
        rasterize: (width, height) => rasterize(element, width, height),
        close,
      },
    };
  },
};
