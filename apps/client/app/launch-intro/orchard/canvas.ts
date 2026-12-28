export type Surface = { readonly canvas: HTMLCanvasElement; readonly context: CanvasRenderingContext2D };

export function createSurface(pixelWidth: number, pixelHeight: number): Surface | null {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, pixelWidth);
  canvas.height = Math.max(1, pixelHeight);
  const context = canvas.getContext("2d");
  return context === null ? null : { canvas, context };
}

export function traceCircle(context: CanvasRenderingContext2D, x: number, y: number, radius: number): void {
  context.beginPath();
  context.arc(x, y, radius, 0, Math.PI * 2);
}

export function fillCircle(context: CanvasRenderingContext2D, x: number, y: number, radius: number): void {
  traceCircle(context, x, y, radius);
  context.fill();
}

export function fillEllipse(
  context: CanvasRenderingContext2D,
  x: number,
  y: number,
  radiusX: number,
  radiusY: number,
  rotation = 0,
): void {
  context.beginPath();
  context.ellipse(x, y, radiusX, radiusY, rotation, 0, Math.PI * 2);
  context.fill();
}
