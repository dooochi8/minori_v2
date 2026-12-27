import { createSurface } from "./canvas";
import { drawFruitSprite, FRUITS_BACK_TO_FRONT, MARK_SIZE, type Fruit, type FruitSprite } from "./fruits";
import { createSeededRandom } from "./math";
import { GLOW_CORE, GLOW_ON_NIGHT, GLOW_ON_PAPER, rgba, type Rgb } from "./palette";
import { paintNightOrchard, type Viewport } from "./scenery";
import type { Flight } from "./timeline";
import { growOrchard, type OrchardDot, type Tree } from "./trees";

const ORCHARD_SEED = 11;
const MARK_SHARE = 0.62;
const MAX_PIXEL_RATIO = 2;
const MAX_CANVAS_PIXELS = 4_000_000;
const GLOW_SPRITE_PIXELS = 256;

export type MarkBox = { readonly x: number; readonly y: number; readonly width: number; readonly height: number };

export type FlightPlan = { readonly markBox: MarkBox; readonly flights: readonly Flight[]; readonly dots: readonly OrchardDot[] };

export type OrchardLayout = FlightPlan & {
  readonly viewport: Viewport;
  readonly pixelRatio: number;
  readonly night: CanvasImageSource;
  readonly sprites: ReadonlyMap<Flight, FruitSprite>;
  readonly glowOnNight: CanvasImageSource;
  readonly glowOnPaper: CanvasImageSource;
};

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

export function planFlights(viewport: Viewport, trees: readonly Tree[]): FlightPlan {
  const fit = markFit(viewport);
  const markBox: MarkBox = {
    x: (viewport.width - MARK_SIZE.width * fit) / 2,
    y: (viewport.height - MARK_SIZE.height * fit) / 2,
    width: MARK_SIZE.width * fit,
    height: MARK_SIZE.height * fit,
  };
  const taken = new Set<OrchardDot>();
  const flights: Flight[] = [];
  for (const fruit of FRUITS_BACK_TO_FRONT) {
    const home = homeDotFor(fruit, trees, taken, viewport);
    if (home === null) continue;
    taken.add(home);
    flights.push({
      fruit,
      home,
      target: { x: markBox.x + fruit.centerX * fit, y: markBox.y + fruit.centerY * fit },
      targetWidth: fruit.radiusX * 2 * fit,
    });
  }
  return { markBox, flights, dots: trees.flatMap((tree) => tree.dots).filter((dot) => !taken.has(dot)) };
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

function drawFruitSprites(flights: readonly Flight[], fit: number, pixelRatio: number): ReadonlyMap<Flight, FruitSprite> | null {
  const sprites = new Map<Flight, FruitSprite>();
  for (const flight of flights) {
    const sprite = drawFruitSprite(flight.fruit, fit, pixelRatio);
    if (sprite === null) return null;
    sprites.set(flight, sprite);
  }
  return sprites;
}

export function layOutOrchard(viewport: Viewport, devicePixelRatio: number): OrchardLayout | null {
  const pixelRatio = orchardPixelRatio(viewport, devicePixelRatio);
  const random = createSeededRandom(ORCHARD_SEED);
  const trees = growOrchard(viewport.width, viewport.height, random);
  const plan = planFlights(viewport, trees);
  const sprites = drawFruitSprites(plan.flights, markFit(viewport), pixelRatio);
  const night = paintNightOrchard(viewport, pixelRatio, trees, new Set(plan.flights.map((flight) => flight.home)), random);
  const glowOnNight = drawGlowSprite(GLOW_ON_NIGHT);
  const glowOnPaper = drawGlowSprite(GLOW_ON_PAPER);
  if (sprites === null || night === null || glowOnNight === null || glowOnPaper === null) return null;
  return { ...plan, viewport, pixelRatio, night, sprites, glowOnNight, glowOnPaper };
}
