import { createSurface } from "./canvas";
import { drawFruitSprite, FRUITS_BACK_TO_FRONT, MARK_SIZE, type Fruit, type FruitName, type FruitSprite } from "./fruits";
import type { Viewport } from "./geometry";
import { createSeededRandom } from "./math";
import { GLOW_CORE, GLOW_ON_NIGHT, GLOW_ON_PAPER, rgba, type Rgb } from "./palette";
import { paintNightOrchard } from "./scenery";
import type { Flight } from "./timeline";
import { growOrchard, type OrchardDot, type Tree } from "./trees";

const ORCHARD_SEED = 11;
const MARK_SHARE = 0.62;
const MAX_PIXEL_RATIO = 2;
const MAX_CANVAS_PIXELS = 4_000_000;
const GLOW_SPRITE_PIXELS = 256;

export type MarkBox = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

type OrchardPlan = {
  readonly fit: number;
  readonly markBox: MarkBox;
  readonly flights: readonly Flight[];
  readonly lensPair: readonly [lowerLeft: Flight, lowerRight: Flight];
  readonly pickedDots: ReadonlySet<OrchardDot>;
  readonly restingDots: readonly OrchardDot[];
};

export type OrchardLayout = OrchardPlan & {
  readonly viewport: Viewport;
  readonly pixelRatio: number;
  readonly night: CanvasImageSource;
  readonly fruits: readonly FlyingFruit[];
  readonly glowOnNight: CanvasImageSource;
  readonly glowOnPaper: CanvasImageSource;
};

export type FlyingFruit = { readonly flight: Flight; readonly sprite: FruitSprite };

export function orchardPixelRatio({ width, height }: Viewport, devicePixelRatio: number): number {
  return Math.min(devicePixelRatio, MAX_PIXEL_RATIO, Math.sqrt(MAX_CANVAS_PIXELS / (width * height)));
}

function markFit({ width, height }: Viewport): number {
  const box = Math.min(width, height) * MARK_SHARE;
  return Math.min(box / MARK_SIZE.width, box / MARK_SIZE.height);
}

function homeDotFor({ launch }: Fruit, trees: readonly Tree[], taken: ReadonlySet<OrchardDot>, { width, height }: Viewport): OrchardDot | null {
  const wantedX = width / 2 + (launch.fromX - 0.5) * Math.min(width, height);
  const otherRowPenalty = width + height;
  const candidates = trees
    .flatMap((tree) => tree.dots.map((dot) => ({
      dot,
      score: Math.abs(dot.x - wantedX) + (dot.y - tree.baseY) * 0.05 + (tree.row === launch.row ? 0 : otherRowPenalty),
    })))
    .filter(({ dot }) => !taken.has(dot) && dot.x >= width * 0.03 && dot.x <= width * 0.97 && dot.y <= height * 0.97);
  return candidates.sort((first, second) => first.score - second.score)[0]?.dot ?? null;
}

function planFlights(viewport: Viewport, trees: readonly Tree[]): OrchardPlan | null {
  const fit = markFit(viewport);
  const markBox: MarkBox = {
    x: (viewport.width - MARK_SIZE.width * fit) / 2,
    y: (viewport.height - MARK_SIZE.height * fit) / 2,
    width: MARK_SIZE.width * fit,
    height: MARK_SIZE.height * fit,
  };
  const pickedDots = new Set<OrchardDot>();
  const flights = new Map<FruitName, Flight>();
  for (const fruit of FRUITS_BACK_TO_FRONT) {
    const home = homeDotFor(fruit, trees, pickedDots, viewport);
    if (home === null) return null;
    pickedDots.add(home);
    flights.set(fruit.name, {
      fruit,
      home,
      target: { x: markBox.x + fruit.centerX * fit, y: markBox.y + fruit.centerY * fit },
      targetWidth: fruit.radiusX * 2 * fit,
    });
  }
  const lowerLeft = flights.get("lowerLeft");
  const lowerRight = flights.get("lowerRight");
  if (lowerLeft === undefined || lowerRight === undefined) return null;
  const restingDots = trees.flatMap((tree) => tree.dots).filter((dot) => !pickedDots.has(dot));
  return { fit, markBox, flights: [...flights.values()], lensPair: [lowerLeft, lowerRight], pickedDots, restingDots };
}

export function planOrchard(viewport: Viewport) {
  const random = createSeededRandom(ORCHARD_SEED);
  const trees = growOrchard(viewport.width, viewport.height, random);
  return { random, trees, plan: planFlights(viewport, trees) };
}

function drawGlowSprite(color: Rgb): CanvasImageSource | null {
  const surface = createSurface(GLOW_SPRITE_PIXELS, GLOW_SPRITE_PIXELS);
  if (surface === null) return null;
  const radius = GLOW_SPRITE_PIXELS / 2;
  const gradient = surface.context.createRadialGradient(radius, radius, 0, radius, radius, radius);
  gradient.addColorStop(0, rgba(GLOW_CORE));
  gradient.addColorStop(0.25, rgba(color, 0.75));
  gradient.addColorStop(1, rgba(color, 0));
  surface.context.fillStyle = gradient;
  surface.context.fillRect(0, 0, GLOW_SPRITE_PIXELS, GLOW_SPRITE_PIXELS);
  return surface.canvas;
}

function drawFlyingFruits({ flights, fit }: OrchardPlan, pixelRatio: number): readonly FlyingFruit[] | null {
  const fruits: FlyingFruit[] = [];
  for (const flight of flights) {
    const sprite = drawFruitSprite(flight.fruit, fit, pixelRatio);
    if (sprite === null) return null;
    fruits.push({ flight, sprite });
  }
  return fruits;
}

export function layOutOrchard(viewport: Viewport, devicePixelRatio: number): OrchardLayout | null {
  const { random, trees, plan } = planOrchard(viewport);
  if (plan === null) return null;
  const pixelRatio = orchardPixelRatio(viewport, devicePixelRatio);
  const fruits = drawFlyingFruits(plan, pixelRatio);
  const night = paintNightOrchard(viewport, pixelRatio, trees, plan.pickedDots, random);
  const glowOnNight = drawGlowSprite(GLOW_ON_NIGHT);
  const glowOnPaper = drawGlowSprite(GLOW_ON_PAPER);
  if (fruits === null || night === null || glowOnNight === null || glowOnPaper === null) return null;
  return { ...plan, viewport, pixelRatio, night, fruits, glowOnNight, glowOnPaper };
}
