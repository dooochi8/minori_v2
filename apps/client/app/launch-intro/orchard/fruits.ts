import { createSurface, traceCircle } from "./canvas";
import { rgba, type Rgb } from "./palette";
import type { TreeRow } from "./trees";

export const MARK_SIZE = { width: 1024, height: 911 } as const;

const LIGHT_ANGLE = 0.47;
const RIM_LIGHT: Rgb = [255, 248, 225];
const LENS_FROM = "rgba(252,222,160,0.94)";
const LENS_TO = "rgba(240,154,118,0.9)";
const LENS_RIMS = [
  { width: 0.2, color: "rgba(255,242,208,0.14)" },
  { width: 0.1, color: "rgba(255,244,214,0.2)" },
  { width: 0.045, color: "rgba(255,246,222,0.26)" },
  { width: 0.016, color: "rgba(255,250,232,0.4)" },
] as const;

export type FruitName = "top" | "left" | "right" | "lowerLeft" | "lowerRight";

export type FruitLaunch = {
  readonly row: TreeRow;
  readonly fromX: number;
  readonly travel: number;
  readonly arriveAt: number;
  readonly lift: number;
};

export type Fruit = {
  readonly name: FruitName;
  readonly centerX: number;
  readonly centerY: number;
  readonly radiusX: number;
  readonly radiusY: number;
  readonly from: string;
  readonly to: string;
  readonly launch: FruitLaunch;
};

export const FRUITS_BACK_TO_FRONT: readonly Fruit[] = [
  {
    name: "top",
    centerX: 511, centerY: 339, radiusX: 335, radiusY: 335,
    from: "rgba(255,236,180,0.96)", to: "rgba(250,206,130,0.92)",
    launch: { row: "back", fromX: 0.86, travel: 0.5, arriveAt: 0.84, lift: 0.16 },
  },
  {
    name: "left",
    centerX: 304, centerY: 461, radiusX: 299, radiusY: 327,
    from: "rgba(253,206,150,0.95)", to: "rgba(246,170,115,0.9)",
    launch: { row: "mid", fromX: 0.26, travel: 0.42, arriveAt: 0.75, lift: 0.04 },
  },
  {
    name: "right",
    centerX: 720, centerY: 461, radiusX: 297, radiusY: 328,
    from: "rgba(222,160,128,0.95)", to: "rgba(196,120,98,0.9)",
    launch: { row: "mid", fromX: 0.74, travel: 0.42, arriveAt: 0.69, lift: 0.04 },
  },
  {
    name: "lowerLeft",
    centerX: 434, centerY: 562, radiusX: 341, radiusY: 341,
    from: "rgba(250,196,150,0.95)", to: "rgba(238,156,115,0.9)",
    launch: { row: "near", fromX: 0.12, travel: 0.36, arriveAt: 0.61, lift: 0.04 },
  },
  {
    name: "lowerRight",
    centerX: 588, centerY: 560, radiusX: 343, radiusY: 343,
    from: "rgba(226,170,135,0.95)", to: "rgba(200,132,108,0.9)",
    launch: { row: "near", fromX: 0.88, travel: 0.34, arriveAt: 0.54, lift: 0.04 },
  },
];

export type Circle = { readonly x: number; readonly y: number; readonly radius: number };

export type FruitSprite = { readonly image: CanvasImageSource; readonly width: number; readonly height: number };

export function drawFruitSprite(fruit: Fruit, fit: number, pixelRatio: number): FruitSprite | null {
  const width = fruit.radiusX * 2 * fit;
  const height = fruit.radiusY * 2 * fit;
  const surface = createSurface(Math.ceil(width * pixelRatio), Math.ceil(height * pixelRatio));
  if (surface === null) return null;
  const { canvas, context } = surface;
  context.setTransform(canvas.width / 2, 0, 0, canvas.height / 2, canvas.width / 2, canvas.height / 2);
  const lightX = Math.sin(LIGHT_ANGLE);
  const lightY = Math.cos(LIGHT_ANGLE);
  const body = context.createLinearGradient(-lightX, -lightY, lightX, lightY);
  body.addColorStop(0, fruit.from);
  body.addColorStop(1, fruit.to);
  traceCircle(context, 0, 0, 1);
  context.fillStyle = body;
  context.fill();
  const rim = context.createRadialGradient(0, 0, 0.82, 0, 0, 1);
  rim.addColorStop(0, rgba(RIM_LIGHT, 0));
  rim.addColorStop(0.75, rgba(RIM_LIGHT, 0.22));
  rim.addColorStop(1, rgba(RIM_LIGHT, 0.05));
  context.fillStyle = rim;
  context.fill();
  return { image: canvas, width, height };
}

type Lens = { readonly centerX: number; readonly centerY: number; readonly halfLength: number; readonly halfWidth: number };

export function lensBetween(first: Circle, second: Circle): Lens | null {
  const distance = Math.hypot(second.x - first.x, second.y - first.y);
  if (distance >= first.radius + second.radius) return null;
  if (distance <= Math.abs(first.radius - second.radius) || distance === 0) {
    const inner = first.radius < second.radius ? first : second;
    return { centerX: inner.x, centerY: inner.y, halfLength: inner.radius, halfWidth: inner.radius };
  }
  const towardX = (second.x - first.x) / distance;
  const towardY = (second.y - first.y) / distance;
  const halfWidth = (first.radius + second.radius - distance) / 2;
  const alongFirst = first.radius - halfWidth;
  const chordDistance = (distance ** 2 + first.radius ** 2 - second.radius ** 2) / (2 * distance);
  return {
    centerX: first.x + towardX * alongFirst,
    centerY: first.y + towardY * alongFirst,
    halfLength: Math.sqrt(Math.max(0, first.radius ** 2 - chordDistance ** 2)),
    halfWidth,
  };
}

export function drawLens(context: CanvasRenderingContext2D, first: Circle, second: Circle, alpha: number): void {
  const lens = lensBetween(first, second);
  if (alpha <= 0 || lens === null) return;
  const size = Math.max(lens.halfLength, lens.halfWidth);
  const lightX = Math.sin(LIGHT_ANGLE) * size;
  const lightY = Math.cos(LIGHT_ANGLE) * size;
  context.save();
  context.globalAlpha = alpha;
  for (const circle of [first, second]) {
    traceCircle(context, circle.x, circle.y, circle.radius);
    context.clip();
  }
  const body = context.createLinearGradient(lens.centerX - lightX, lens.centerY - lightY, lens.centerX + lightX, lens.centerY + lightY);
  body.addColorStop(0, LENS_FROM);
  body.addColorStop(1, LENS_TO);
  context.fillStyle = body;
  context.fillRect(lens.centerX - size, lens.centerY - size, size * 2, size * 2);
  for (const rim of LENS_RIMS) {
    context.lineWidth = Math.max(0.5, rim.width * lens.halfLength);
    context.strokeStyle = rim.color;
    for (const circle of [first, second]) {
      traceCircle(context, circle.x, circle.y, circle.radius);
      context.stroke();
    }
  }
  context.restore();
}
